// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { PreprocDiagnosticCode } from './preprocDiagnosticCode';
import type { ProblemCollection } from '../core/problemCollection';
import { mapToOriginalLocation } from '../core/sourceOffset';
import type { CompilerIncludeSyntax } from '../parser/preproc/compilerIncludeParser';
import { CompilerSource } from '../source/compilerSource';
import { FileSource } from '../source/fileSource';
import type { IncludeSourceResolver } from './includeSourceResolver';
import { CompilerIncludeMetadata, type CompilerIncludeResult, type ExternalIncludeMetadata } from './compilerIncludeMetadata';

interface IncludeFrame {
    readonly source: FileSource;
    /** Exclusive end in the current compiler coordinates, including padding. */
    end: number;
}

/** Executes active, syntactically complete compiler INCLUDEs at the parser's
 * line barrier. Physical sources are immutable and each execution gets a new
 * FileSource. No external preprocessing or semantic scopes are introduced.
 * The stack is synchronized lazily at the next INCLUDE; a finished file no
 * longer counts toward depth or recursion, even when it ended at parent EOF.
 */
export class CompilerIncludeManager {
    private static readonly MAX_DEPTH = 8;
    private readonly active: IncludeFrame[] = [];
    private readonly metadata: CompilerIncludeMetadata;

    constructor(
        private readonly source: CompilerSource,
        private readonly resolver: IncludeSourceResolver,
        private readonly problems: ProblemCollection,
        external?: ExternalIncludeMetadata
    ) { this.metadata = new CompilerIncludeMetadata(external); }

    /** Final metadata uses the same lexical offsets as the completed AST. */
    get result(): CompilerIncludeResult { return this.metadata.snapshot(); }

    execute(include: CompilerIncludeSyntax): void {
        const keyword = include.keyword.lexicalLocation;
        if (!keyword || keyword.source !== this.source) {
            throw new Error('Compiler INCLUDE must belong to the current CompilerSource.');
        }
        const start = keyword.span.start;
        while (this.active.length && start >= this.active[this.active.length - 1]!.end) {
            this.active.pop();
        }
        const parent = this.active[this.active.length - 1];
        if (include.lineEnd < keyword.span.end || include.lineEnd > (parent?.end ?? this.source.length)) {
            throw new Error('Compiler INCLUDE crosses an input boundary.');
        }
        const origin = mapToOriginalLocation(keyword);
        const parentOccurrence = this.metadata.parentOf(keyword);
        const report = (code: PreprocDiagnosticCode, message: string) => this.problems.error(include.path.location ?? origin, message,
            { code, ...(parentOccurrence ? { includeOccurrenceId: parentOccurrence.id } : {}) });
        if (this.active.length >= CompilerIncludeManager.MAX_DEPTH) {
            report(PreprocDiagnosticCode.CompilerIncludeDepthExceeded, 'Maximum #INCLUDE depth (8) exceeded.');
            return;
        }
        // The entire external expansion is the compiler's root input. Its
        // physical origin mapping is for navigation, not a second file stack.
        // Inside an internal include, resolve relative to the open file.
        const includingUri = parent?.source.uri ?? this.source.uri;
        const isRecursive = (uri: string) => uri === this.source.uri
            || this.active.some(frame => frame.source.uri === uri);
        // Perform the real lookup first. Capture-side resolvers record it in
        // resolveInclude(); resolveIncludeUri() is not an independent lookup.
        // Resolver contract: null means missing. Exceptions (e.g. incomplete
        // worker snapshots) are infrastructure failures and must propagate.
        const document = this.resolver.resolveInclude(includingUri, include.path.value);
        const watchUri = document?.uri ?? this.resolver.resolveIncludeUri?.(includingUri, include.path.value);
        if (watchUri) this.metadata.watch(watchUri);
        if (!document) {
            report(PreprocDiagnosticCode.CompilerIncludeFileNotFound, `#INCLUDE file '${include.path.value}' not found.`);
            return;
        }
        if (isRecursive(document.uri)) {
            report(PreprocDiagnosticCode.RecursiveCompilerInclude, `Recursive #INCLUDE '${include.path.value}'.`);
            return;
        }
        const file = new FileSource(document.uri, document.getText());
        if (!file.length) {
            this.metadata.record(include, file, {start: include.lineEnd, end: include.lineEnd}, parentOccurrence);
            return;
        }
        const offset = include.lineEnd;
        const before = offset > 0 && !/[\r\n]/.test(this.source.getText({ start: offset - 1, end: offset }));
        // Avoid fusing a terminal standalone CR with the parent's next LF.
        const after = !/[\r\n]$/.test(file.text)
            || (file.text.endsWith('\r') && this.source.text[offset] === '\n');
        const inserted = this.source.insertSource(offset, file, { before, after });
        this.metadata.record(include, file, inserted, parentOccurrence);
        const length = inserted.end - inserted.start;
        // The child's complete expansion belongs to every still-open parent.
        for (const frame of this.active) frame.end += length;
        this.active.push({ source: file, end: inserted.end });
    }
}

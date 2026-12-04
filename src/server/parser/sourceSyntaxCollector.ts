// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstNode } from '../ast/astNode';
import type { Location } from '../core/location';
import type { ProblemCollection } from '../core/problemCollection';
import { Severity } from '../core/severity';
import { TokenKind, type Token } from '../lexer/token';
import type { CompilerDirectiveSyntax } from './parserCompilerDirectives';

/** Records committed grammar boundaries, not speculative lookahead. The AST
 * deliberately does not gain presentation-specific fields. */
export class SourceSyntaxCollector {
    private last: Token | undefined;
    private readonly constructs: Location[] = [];
    private readonly directives: Location[] = [];

    get constructLocations(): readonly Location[] { return this.constructs; }
    get directiveLocations(): readonly Location[] { return this.directives; }

    consumed(token: Token): void {
        if (token.kind !== TokenKind.Newline && token.kind !== TokenKind.Comment
            && token.kind !== TokenKind.EOF) this.last = token;
    }

    capture<T extends AstNode>(start: Token, problems: ProblemCollection, parse: () => T | undefined): T | undefined {
        const checkpoint = problems.size();
        const previous = this.last;
        const node = parse();
        const end = this.last;
        if (node && end && end !== previous && end.location.source === start.location.source
            && start.location.span.start < end.location.span.end
            && end.kind === TokenKind.Operator && end.location.source.getText(end.location.span) === ';'
            && !problems.toArray().slice(checkpoint).some(p => p.severity === Severity.Error)) {
            this.constructs.push({ source: start.location.source,
                span: { start: start.location.span.start, end: end.location.span.end } });
        }
        return node;
    }

    /** Called before the directive receiver can insert INCLUDE text. */
    directive(syntax: CompilerDirectiveSyntax): void {
        const start = syntax.keyword.lexicalLocation;
        if (!start) return;
        const end = syntax.termination === 'next-directive' || syntax.termination === 'eof'
            ? syntax.terminator.location.span.start : syntax.terminator.location.span.end;
        if (end > start.span.start) this.directives.push({ source: start.source,
            span: { start: start.span.start, end } });
    }
}

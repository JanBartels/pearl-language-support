// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ProblemCollection } from '../core/problemCollection';
import { LexerTokenStream } from '../lexer/lexerTokenStream';
import { Parser } from '../parser/parser';
import { SourceSyntaxCollector } from '../parser/sourceSyntaxCollector';
import { collectSourceSyntaxSites } from './sourceSyntaxProjector';
import type { Source } from '../source/source';
import { ConditionalStack } from '../preproc/conditionalStack';
import { CompilerIncludeManager } from '../preproc/compilerIncludeManager';
import { collectCompilerControlMetadata } from '../preproc/compilerControlMetadata';
import { CompilerInactiveRegionCollector } from '../preproc/compilerInactiveRegionCollector';
import { createPredefinedMacroTable } from '../preproc/createPredefinedMacroTable';
import type { IncludeSourceResolver } from '../preproc/includeSourceResolver';
import { InternalPreprocessor } from '../preproc/internalPreprocessor';
import { Preprocessor } from '../preproc/preprocessor';
import { PreprocessorContext } from '../preproc/preprocessorContext';
import { PreprocessorConditionalBlockCollection } from '../preproc/preprocessorConditionalBlockCollection';
import { PreprocessorConditionalBlockStack } from '../preproc/preprocessorConditionalBlockStack';
import { EarlySemanticPass } from '../semantic/earlySemanticPass';
import { SemanticAnalysisState } from '../semantic/semanticAnalysisState';
import type { PearlSettings } from '../settings/pearlSettings';
import { CompilerSource } from '../source/compilerSource';
import type { ExpandedSource } from '../source/expandedSource';
import type { FileSource } from '../source/fileSource';
import type { Logger } from '../utility/logging/logger';
import { collectBlockComments } from './analysis';

/** Complete the external phase exactly once per run, before compiler input exists. */
export function preprocessCompilerInput(fileSource: FileSource, settings: PearlSettings,
    resolver: IncludeSourceResolver, problems: ProblemCollection, logger: Logger) {
    const context = new PreprocessorContext(resolver, createPredefinedMacroTable(settings),
        new ConditionalStack(), new PreprocessorConditionalBlockStack());
    const preprocessorConditionalBlocks = new PreprocessorConditionalBlockCollection();
    const { tokens, expanded } = Preprocessor.createExpandedFromSource(fileSource, context, problems,
        preprocessorConditionalBlocks, logger);
    return { tokens, context, expanded, preprocessorConditionalBlocks };
}

/** Conservative negative test on the COMPLETE externally expanded text.
 * False positives (e.g. comments) only cost a parse. Never infer which paths
 * are active here. A nested internal include requires a first root INCLUDE. */
export function mayContainCompilerIncludes(source: ExpandedSource): boolean {
    return source.text.includes('#INCLUDE');
}

/** Shared first compiler pass for validation and snapshot discovery. No LSP,
 * registry or complete semantic traversal. All resolver requests are real. */
export function runCompilerFirstPass(input: ReturnType<typeof preprocessCompilerInput>,
    settings: PearlSettings, resolver: IncludeSourceResolver, logger: Logger, collectSyntax = false) {
    const { expanded, context } = input;
    const lexicalProblems = new ProblemCollection();
    const parserProblems = new ProblemCollection();
    const early = new EarlySemanticPass(new SemanticAnalysisState({
        compilerFamily: settings.compilerFamily === '68k' ? '68k' : 'powerpc'
    }));
    // Keep the existing immutable source and its coordinates on the fast path.
    const compilerSource = mayContainCompilerIncludes(expanded.source)
        ? new CompilerSource(expanded.source) : undefined;
    const source = compilerSource ?? expanded.source;
    const includes = compilerSource
        ? new CompilerIncludeManager(compilerSource, resolver, parserProblems, context) : undefined;
    const internal = new InternalPreprocessor(early, parserProblems, logger, includes);
    const stream = new LexerTokenStream(source, lexicalProblems, logger, internal);
    const syntax = collectSyntax ? new SourceSyntaxCollector() : undefined;
    const ast = new Parser(stream, parserProblems, logger, early, internal, syntax).parse();
    internal.finish();
    const state = early.finish();
    compilerSource?.seal();
    const metadata = includes?.result ?? {
        includedSourceUris: [...context.includedSourceUris],
        includeOccurrences: context.includeOccurrences,
        watchedIncludeUris: [...context.watchedIncludeUris]
    };
    const compilerInactiveRegions = new CompilerInactiveRegionCollector().collect(
        expanded.source.rootSource, stream.inactiveConditionalLocations,
        internal.switchedComments, metadata.includeOccurrences);
    const compilerConditions = internal.blocks.flatMap(block => block.condition ? [block.condition] : []);
    // Closing order differs from opening order for nested conditions. Preserve
    // compiler-source order (including the identity of repeated includes).
    compilerConditions.sort((a, b) => a.keyword.lexicalLocation!.span.start - b.keyword.lexicalLocation!.span.start);
    const sourceSyntax = syntax ? collectSourceSyntaxSites(source,
        new Set<Source>([expanded.source.rootSource, ...context.includeOccurrences.flatMap(o => o.source ? [o.source] : [])]),
        context.physicalComments, stream.comments, context.directiveLocations, syntax,
        internal.switchedComments.map(comment => comment.syntax.payload)) : [];
    return { ast, state, source, metadata, lexicalProblems, parserProblems, compilerConditions, sourceSyntax,
        switchedComments: internal.switchedComments, compilerInactiveRegions,
        compilerControls: collectCompilerControlMetadata(internal.blocks, internal.switchedComments),
        compilerBlockComments: collectBlockComments(stream.comments) };
}

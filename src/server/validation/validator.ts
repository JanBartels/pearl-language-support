// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { PreprocDiagnosticCode } from '../preproc/preprocDiagnosticCode';
import { AnalysisResult } from './analysisResult';
import { Analysis } from './analysis';
import { preprocessCompilerInput, runCompilerFirstPass } from './compilerFirstPass';
import { FileSource } from '../source/fileSource';

import { ProblemCollection } from '../core/problemCollection';
import type { Location } from '../core/location';
import { ProblemTag } from '../core/problemTag';
import type { InactiveSourceRegion } from '../preproc/inactiveSourceRegion';
import { PreprocessorInactiveRegionCollector } from '../preproc/preprocessorInactiveRegionCollector';
import { findIncludeOccurrenceIdAt, type IncludeOccurrence } from '../preproc/includeOccurrence';
import { mapToOriginalLocation } from '../core/sourceOffset';
import type { Source } from '../source/source';
import { MacroOccurrenceIndex } from '../preproc/macroOccurrenceIndex';
import { UnusedMacroAnalyzer, UNUSED_MACRO_DIAGNOSTIC_CODE } from '../preproc/unusedMacroAnalyzer';

import { TextDocument } from 'vscode-languageserver-textdocument';
import { PearlSettings } from '../settings/pearlSettings';
import { WorkspaceManager } from '../utility/workspace';
import { DocumentRegistry } from '../utility/documentRegistry';
import type { IncludeSourceResolver } from '../preproc/includeSourceResolver';
import { Logger } from '../utility/logging/logger';

import { AstDumper } from '../ast/astDumper';

import { SemanticAnalyzer } from '../semantic/semanticAnalyzer';
import { SymbolReferenceCollector } from '../semantic/symbolReferenceCollector';
import { SymbolReferenceResolver } from '../semantic/symbolReferenceResolver';
import { SymbolOccurrenceIndex } from '../semantic/symbolOccurrenceIndex';
import { SymbolHighlightCollector } from '../semantic/symbolHighlightCollector';
import { MacroHighlightCollector } from '../semantic/macroHighlightCollector';
import { OperatorHighlightCollector } from '../semantic/operatorHighlightCollector';
import { UnusedSymbolAnalyzer } from '../semantic/unusedSymbolAnalyzer';
import { CompilerControlAnalyzer } from '../semantic/compilerControlAnalyzer';
import {
    SemanticDiagnostic,
    SemanticDiagnosticCode,
    SemanticDiagnosticSeverity
} from '../semantic/semanticDiagnostic';


const DUMP_AST: boolean = false;


export class Validator {

    private readonly documentRegistry: DocumentRegistry | undefined;
    private readonly logger: Logger;

    /** Snapshot-only compiler: no workspace or live document registry is needed. */
    constructor(logger: Logger);
    /** Compatible with existing LSP and test construction sites. */
    constructor(workspaceManager: WorkspaceManager, documentRegistry: DocumentRegistry, logger: Logger);
    constructor(workspaceManagerOrLogger: WorkspaceManager | Logger,
                documentRegistry?: DocumentRegistry, logger?: Logger) {
        this.documentRegistry = documentRegistry;
        this.logger = logger ?? workspaceManagerOrLogger as Logger;
    }


    async analyze(
        document: TextDocument,
        settings: PearlSettings,
        includeSourceResolver?: IncludeSourceResolver
    ): Promise<AnalysisResult> {
        const resolver = includeSourceResolver ?? this.documentRegistry;
        if (!resolver) {
            throw new Error('Validator requires an IncludeSourceResolver for snapshot-only analysis');
        }

        this.logger.debug?.(`Analyzing ${document.uri}`);
        this.logger.debug?.('[pearl] settings = ' + JSON.stringify(settings));

        const problems = new ProblemCollection();
        const fileSource = FileSource.fromDocument(document);
        const input = preprocessCompilerInput(fileSource, settings, resolver, problems, this.logger);
        const { tokens, context, expanded, preprocessorConditionalBlocks } = input;

        // The expanded result owns macro navigation metadata. The legacy array
        // passed to createExpanded only serves the old preprocessor code path.
        // Textual expansion emits its references directly into the result builder.
        const effectiveMacroReferences = [...expanded.macroReferences];
        const macroOccurrences = new MacroOccurrenceIndex(
            context.macroDefinitions, effectiveMacroReferences
        );
        for (const definition of new UnusedMacroAnalyzer().analyze(macroOccurrences)) {
            if (!definition.location) continue;
            problems.warning(
                definition.location,
                `Macro '${definition.name}' is unused.`,
                { code: UNUSED_MACRO_DIAGNOSTIC_CODE, tags: [ProblemTag.Unnecessary] }
            );
        }

        // Inactive source ranges are editor metadata produced by the preprocessor.
        // No disabled text is parsed or semantically analyzed.
        const inactiveRegions = new PreprocessorInactiveRegionCollector().collectWithOrigins(
            preprocessorConditionalBlocks
        );
        this.addInactiveRegionHints(problems, inactiveRegions, 'Inactive code (preprocessor).',
            PreprocDiagnosticCode.InactiveCode);

        const first = runCompilerFirstPass(input, settings, resolver, this.logger, true);
        const { ast, compilerBlockComments, metadata, compilerInactiveRegions, compilerControls: compilerControlMetadata } = first;
        this.addInactiveRegionHints(problems, compilerInactiveRegions, 'Inactive code (compiler).',
            PreprocDiagnosticCode.InactiveCompilerCode);
        this.addCompilerProblems(problems, first.lexicalProblems, metadata.includeOccurrences);
        this.addCompilerProblems(problems, first.parserProblems, metadata.includeOccurrences);

        if (DUMP_AST) {
            this.logger.debug?.(
                AstDumper.dump(ast)
            );
        }

        // ----------------------------
        // Syntaktische Symbolreferenzen (unabhaengig von der Semantik)
        // ----------------------------

        const symbolReferences = new SymbolReferenceCollector().collect(ast, first.compilerConditions, first.switchedComments);

        // ----------------------------
        // Semantik
        // ----------------------------

        const semanticAnalyzer = new SemanticAnalyzer();
        let semanticContext = semanticAnalyzer.analyzeWithState(ast, first.state, compilerBlockComments);

        // Inactive branches are already absent from the compiler input; macro-generated
        // comments are present and share their Source with parsed AST locations.
        const compilerControls = new CompilerControlAnalyzer().analyzeWithEntryPoints(
            ast,
            compilerBlockComments,
            semanticContext
        );

        semanticContext = semanticContext.withAdditionalDiagnostics(
            compilerControls.diagnostics
        );

        // ----------------------------
        // Symbolbindungen zu den syntaktischen Referenzen zuordnen
        // ----------------------------

        const symbolReferenceResolutions = new SymbolReferenceResolver().resolve(
            symbolReferences, semanticContext
        );

        const symbolOccurrences = new SymbolOccurrenceIndex(
            symbolReferenceResolutions, semanticContext
        );

        // ----------------------------
        // Verwendung der aufgeloesten Symbole (unabhaengiger semantischer Pass)
        // ----------------------------

        const unused = new UnusedSymbolAnalyzer().analyze(
            semanticContext, symbolReferenceResolutions, compilerControls.gProcedures
        );
        semanticContext = semanticContext.withSymbolUsages(unused.usages, unused.diagnostics);

        this.addSemanticDiagnostics(problems, semanticContext.diagnostics, first.source, metadata.includeOccurrences);

        // Compiler-side classifications only: no duplicate lexical highlighting
        // of keywords and literals already covered by the TextMate grammar.
        const sourceHighlights = [
            ...new SymbolHighlightCollector().collect(semanticContext, symbolOccurrences),
            ...new MacroHighlightCollector().collect(macroOccurrences),
            ...new OperatorHighlightCollector().collect(ast, semanticContext)
        ];

        // ----------------------------
        // Analysis
        // ----------------------------

        this.logger.debug?.(
            `Analysis finished: ${problems.size()} problems`
        );

        const analysis = new Analysis(
            fileSource,
            tokens,
            ast,
            problems,
            effectiveMacroReferences,
            preprocessorConditionalBlocks,
            semanticContext,
            symbolReferences,
            symbolReferenceResolutions,
            symbolOccurrences,
            context.macroDefinitions,
            macroOccurrences,
            compilerBlockComments,
            sourceHighlights,
            compilerInactiveRegions,
            compilerControlMetadata,
            first.sourceSyntax
        );

        return AnalysisResult.create(
            analysis,
            [analysis],
            metadata.includedSourceUris,
            metadata.includeOccurrences,
            metadata.watchedIncludeUris
        );
    }


    /** Both phases use the same presentation contract; retain the collector's
     * occurrence identity rather than guessing it again from the URI. */
    private addInactiveRegionHints(problems: ProblemCollection, regions: readonly InactiveSourceRegion[], message: string, code: PreprocDiagnosticCode): void {
        for (const region of regions) {
            problems.hint(region.location, message, {
                code,
                tags: [ProblemTag.Unnecessary],
                ...(region.includeOccurrenceId === undefined ? {} : {
                    includeOccurrenceId: region.includeOccurrenceId
                })
            });
        }
    }

    /** Exact physical Source identity is sufficient when a parser/semantic
     * diagnostic no longer carries its lexical location. URI alone is not. */
    private occurrenceIdForLocation(location: Location, occurrences: readonly IncludeOccurrence[]): string | undefined {
        const source = mapToOriginalLocation(location).source;
        const matches = occurrences.filter(occurrence => occurrence.source === source);
        return matches.length === 1 ? matches[0]!.id : undefined;
    }

    private addCompilerProblems(target: ProblemCollection, input: ProblemCollection,
        occurrences: readonly IncludeOccurrence[]): void {
        for (const problem of input) {
            const id = this.occurrenceIdForLocation(problem.location, occurrences);
            target.add(id === undefined ? problem : problem.withIncludeOccurrenceId(id));
        }
    }

    private addSemanticDiagnostics(
        problems: ProblemCollection,
        diagnostics: readonly SemanticDiagnostic[],
        compilerSource: Source,
        includeOccurrences: readonly IncludeOccurrence[]
    ): void {

        for (const diagnostic of diagnostics) {
            // A physical FileSource instance identifies its execution. If
            // identity is unavailable, the lexical position can distinguish
            // executions in the actual compiler coordinate space.
            const lexical = diagnostic.lexicalLocation;
            const occurrenceId = this.occurrenceIdForLocation(diagnostic.location, includeOccurrences)
                ?? (lexical?.source === compilerSource
                ? findIncludeOccurrenceIdAt(
                    includeOccurrences,
                    mapToOriginalLocation(diagnostic.location).source.uri,
                    lexical.span
                ) : undefined);
            const caseOverlap = diagnostic.code === SemanticDiagnosticCode.OverlappingCaseAlternative
                || diagnostic.code === SemanticDiagnosticCode.RedundantCaseSelection;
            const options = {
                ...(caseOverlap && diagnostic.relatedLocations !== undefined
                    && { relatedLocations: diagnostic.relatedLocations }),
                ...(diagnostic.tags !== undefined && { tags: diagnostic.tags }),
                // Preserve the stable semantic identity for every diagnostic.
                // The publisher independently selects codes eligible for consolidation.
                code: diagnostic.code,
                ...(occurrenceId !== undefined && { includeOccurrenceId: occurrenceId })
            };

            switch (diagnostic.severity) {

                case SemanticDiagnosticSeverity.Error:
                    problems.error(
                        diagnostic.location,
                        diagnostic.message,
                        options
                    );
                    break;

                case SemanticDiagnosticSeverity.Warning:
                    problems.warning(
                        diagnostic.location,
                        diagnostic.message,
                        options
                    );
                    break;
            }
        }
    }


    handleConfigurationChanged(): void {
        this.logger.debug?.('Configuration changed – invalidating include cache');
        this.documentRegistry?.invalidateAllIncludes();
    }
}

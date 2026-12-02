// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location } from '../core/location';
import type { SourceOffset } from '../core/sourceOffset';
import type { SourceValue } from '../core/sourceValue';
import { CompilerControlLookup } from '../preproc/compilerControlLookup';
import { isDirectCompilerControlAnchor } from '../preproc/compilerControlMetadata';
import { AMBIGUOUS_MACRO_OCCURRENCE } from '../preproc/macroOccurrenceIndex';
import { lookupIncludeTarget, type IncludeOccurrence } from '../preproc/includeOccurrence';
import { PreprocessorConditionalBlockLookup } from '../preproc/preprocessorConditionalBlockLookup';
import { lookupSymbolDefinition } from '../semantic/bindingIndex';
import { lookupLocalSpecificationRelation } from '../semantic/localSpecificationRelation';
import type { Analysis } from '../validation/analysis';
import type { AnalysisResult } from '../validation/analysisResult';
import { isOperatorAtPosition, operatorEndFallback } from './operatorCursor';

export type DefinitionTarget =
    | { readonly kind: 'include'; readonly occurrence: IncludeOccurrence }
    | { readonly kind: 'macro' | 'macro-undefinition'; readonly location: Location }
    | { readonly kind: 'semantic'; readonly definition: SourceValue<string> };

/** Resolve a direct compiler-control name using the original first-pass
 * binding. The hover anchors delimit the control syntax, but are NOT the
 * SourceValues carrying semantic identity. No lookup in the final scope. */
function lookupSemanticDefinition(analysis: Analysis, position: SourceOffset): SourceValue<string> | undefined {
    const control = CompilerControlLookup.lookup(analysis.compilerControls, position);
    if (control) {
        if (control.directive !== 'opening') return undefined;
        const anchors = control.control.opening.anchors.filter(anchor => anchor.contains(position) && isDirectCompilerControlAnchor(anchor));
        const matches = analysis.symbolReferenceResolutions.all.filter(resolution => {
            const identifier = resolution.reference.identifier;
            const lexical = identifier.lexicalLocation;
            return identifier.contains(position) && lexical && anchors.some(anchor => {
                const site = anchor.lexicalLocation;
                return site?.source === lexical.source && site.span.start <= lexical.span.start
                    && site.span.end >= lexical.span.end;
            });
        });
        const match = matches.length === 1 ? matches[0] : undefined;
        return match?.kind === 'bound' && match.declaration.location ? match.declaration : undefined;
    }
    const semantic = analysis.semanticContext;
    const lookup = semantic && analysis.ast.lookupSourceValue(position);
    if (!semantic || !lookup) return undefined;
    const operator = semantic.operators.lookup(lookup.element);
    if (operator) return semantic.operators.lookupAt(position) === operator ? operator.name : undefined;
    return lookupLocalSpecificationRelation(semantic.localSpecificationRelations, lookup.element)?.definition
        ?? lookupSymbolDefinition(semantic.bindings, lookup.element);
}

/** One read-only decision for both F12 and the subsequent context request.
 * Include targets are actual executions, never a new file-system lookup.
 * Preserve external macro precedence and the existing identifier-end fallback. */
export function lookupDefinitionTarget(
    result: AnalysisResult, position: SourceOffset,
    fallback: SourceOffset | undefined, parentId: string | undefined,
    repeatedInclude: boolean
): DefinitionTarget | undefined {
    const analysis = result.rootAnalysis;
    const unitUri = analysis.source.uri;
    const include = lookupIncludeTarget(result.includeOccurrences, unitUri,
        position.uri, position.offset, position.uri === unitUri ? undefined : parentId);
    if (include) return { kind: 'include', occurrence: include };

    const positions = fallback && !isOperatorAtPosition(analysis, position) ? [position, fallback] : [position];
    if (!repeatedInclude || parentId !== undefined) {
        for (const candidate of positions) {
            const location = PreprocessorConditionalBlockLookup.lookupUndefinition(
                analysis.preprocessorConditionalBlocks, candidate, parentId);
            if (location) return { kind: 'macro-undefinition', location };
        }
    }
    if (!repeatedInclude || position.occurrenceSource) {
        for (const candidate of positions) {
            const macro = analysis.macroOccurrences.lookupAt(candidate);
            if (macro === undefined) continue;
            if (macro === AMBIGUOUS_MACRO_OCCURRENCE) return undefined;
            const location = macro.group.definition.location;
            // A predefined macro is still a macro, not a PEARL declaration
            // at the same generated anchor.
            return location ? { kind: 'macro', location } : undefined;
        }
    }
    for (const candidate of positions) {
        const definition = lookupSemanticDefinition(analysis, candidate);
        if (definition?.location) return { kind: 'semantic', definition };
    }
    const operatorFallback = operatorEndFallback(analysis, position);
    if (operatorFallback) {
        const definition = lookupSemanticDefinition(analysis, operatorFallback);
        if (definition?.location) return { kind: 'semantic', definition };
    }
    return undefined;
}

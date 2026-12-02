// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location as LspLocation, Position } from 'vscode-languageserver';
import type { SourceValue } from '../core/sourceValue';
import type { Span } from '../core/span';
import type { Source } from '../source/source';
import { mapToOriginalLocation } from '../core/sourceOffset';
import type { SymbolOccurrences } from '../semantic/symbolOccurrenceIndex';
import type { Analysis } from '../validation/analysis';
import type { DocumentRegistry } from '../utility/documentRegistry';
import { mapLspLocation } from './lspLocationMapper';
import { identifierEndFallbackPosition } from './identifierEndFallback';
import { isOperatorAtPosition, operatorEndFallback } from './operatorCursor';

/**
 * Converts compiler symbol and operator occurrences to the original physical documents.
 * This layer does not resolve names or scopes and never scans source text.
 */
export function findReferences(
    analysis: Analysis,
    uri: string,
    position: Position,
    includeDeclaration: boolean,
    registry: DocumentRegistry,
    // TEMP-NAV-DEBUG: optional trace callback; remove together with the added comma
    trace?: (message: string) => void,
    occurrenceSpan?: Readonly<Span>,
    occurrenceSource?: Source
): LspLocation[] {
    const occurrences = [...analysis.symbolOccurrences.all,
        ...(analysis.semanticContext?.operators.occurrences ?? [])];
    const candidates: SymbolOccurrences[] = [];

    // Match an editor position using URI and range. The AST has a source-aware
    // lookup too; the occurrence index preserves semantic identity here.
    for (const group of occurrences) {
        const sites = [...group.declarations, ...group.references];
        if (sites.some(value => atCursor(value, uri, position, registry, occurrenceSpan, occurrenceSource))) {
            candidates.push(group);
        }
    }

    // A double-click can leave the caret exactly after the identifier. Keep
    // half-open ranges; retry at the previous character only when the normal
    // lookup found no occurrence and this is an identifier boundary.
    if (candidates.length === 0) {
        const document = registry.get(uri);
        const sourcePosition = document && {
            uri, offset: document.offsetAt(position),
            ...(occurrenceSpan ? {occurrenceSpan} : {}),
            ...(occurrenceSource ? {occurrenceSource} : {})
        };
        const operatorFallback = sourcePosition && operatorEndFallback(analysis, sourcePosition);
        const fallback = document && sourcePosition && (operatorFallback
            ? document.positionAt(operatorFallback.offset)
            : !isOperatorAtPosition(analysis, sourcePosition) && identifierEndFallbackPosition(document, position));
        if (fallback) {
            for (const group of occurrences) {
                const sites = [...group.declarations, ...group.references];
                if (sites.some(value => atCursor(value, uri, fallback, registry, occurrenceSpan, occurrenceSource))) {
                    candidates.push(group);
                }
            }
            if (candidates.length > 0) {
                // TEMP-NAV-DEBUG: keep the general navigation diagnostics.
                trace?.(`navigationEndFallback=${fallback.line}:${fallback.character} cursorCandidates=${candidates.length}`);
            }
        }
    }

    // BEGIN TEMP-NAV-DEBUG: index lookup diagnostics
    trace?.(`occurrenceGroups=${occurrences.length} cursorCandidates=${candidates.length}`);
    if (candidates.length === 1) {
        trace?.(`matchedGroup declarations=${candidates[0]!.declarations.length} references=${candidates[0]!.references.length}`);
    }
    // END TEMP-NAV-DEBUG
    // Distinct macro expansions can map to the same invocation range.
    // Never guess a target if that physical position is ambiguous.
    if (candidates.length !== 1) {
        // TEMP-NAV-DEBUG: reason for missing reference result
        trace?.(`reason=${candidates.length === 0 ? 'no-cursor-occurrence' : 'ambiguous-cursor-occurrence'}`);
        return [];
    }

    const group = candidates[0]!;
    const results: LspLocation[] = [];
    const seen = new Set<string>();
    const values = includeDeclaration
        ? [...group.declarations, ...group.references]
        : group.references;

    for (const value of values) {
        const location = value.location && mapLspLocation(value.location, registry);
        if (!location) continue;
        const key = `${location.uri}:${location.range.start.line}:${location.range.start.character}:` +
            `${location.range.end.line}:${location.range.end.character}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push(location);
    }

    // TEMP-NAV-DEBUG: mapped reference result count
    trace?.(`mappedResults=${results.length} rawOccurrences=${values.length}`);
    return results.sort(compareLocations);
}

function atCursor(
    source: SourceValue<string>,
    uri: string,
    position: Position,
    registry: DocumentRegistry,
    occurrenceSpan?: Readonly<Span>,
    occurrenceSource?: Source
): boolean {
    if (occurrenceSpan) {
        const lexical = source.lexicalLocation?.span;
        if (!lexical || lexical.start < occurrenceSpan.start || lexical.end > occurrenceSpan.end) return false;
    }
    if (occurrenceSource && (!source.location || mapToOriginalLocation(source.location).source !== occurrenceSource)) return false;
    const location = source.location && mapLspLocation(source.location, registry);
    return !!location && location.uri === uri &&
        comparePositions(location.range.start, position) <= 0 &&
        comparePositions(position, location.range.end) < 0;
}

function comparePositions(left: Position, right: Position): number {
    return left.line - right.line || left.character - right.character;
}

function compareLocations(left: LspLocation, right: LspLocation): number {
    return left.uri.localeCompare(right.uri)
        || comparePositions(left.range.start, right.range.start)
        || comparePositions(left.range.end, right.range.end);
}

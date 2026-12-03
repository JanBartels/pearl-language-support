// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location as LspLocation, Position } from 'vscode-languageserver';
import type { Span } from '../core/span';
import type { Source } from '../source/source';
import type { Analysis } from '../validation/analysis';
import type { DocumentRegistry } from '../utility/documentRegistry';
import { mapLspLocation } from './lspLocationMapper';
import { AMBIGUOUS_OCCURRENCE, lookupOccurrenceGroup, comparePositions } from './occurrenceGroupLookup';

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
    const group = lookupOccurrenceGroup(analysis, uri, position, registry,
        trace, occurrenceSpan, occurrenceSource);
    if (!group || group === AMBIGUOUS_OCCURRENCE) return [];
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

function compareLocations(left: LspLocation, right: LspLocation): number {
    return left.uri.localeCompare(right.uri)
        || comparePositions(left.range.start, right.range.start)
        || comparePositions(left.range.end, right.range.end);
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { DocumentHighlight, DocumentHighlightKind, Position, Range } from 'vscode-languageserver';
import type { Location } from '../core/location';
import { mapToOriginalLocation } from '../core/sourceOffset';
import { AMBIGUOUS_MACRO_OCCURRENCE } from '../preproc/macroOccurrenceIndex';
import { SymbolAccessKind } from '../semantic/symbolUsageIndex';
import type { Analysis } from '../validation/analysis';
import type { DocumentRegistry } from '../utility/documentRegistry';
import type { Span } from '../core/span';
import type { Source } from '../source/source';
import { lookupMacroOccurrence } from './findMacroReferences';
import { AMBIGUOUS_OCCURRENCE, comparePositions, lookupOccurrenceGroup, matchesOccurrenceContext } from './occurrenceGroupLookup';
import { mapLspLocation } from './lspLocationMapper';

// LSP DocumentHighlightKind wire values. Keep this projection independent of
// the server runtime, like the other pure navigation providers.
const Text: DocumentHighlightKind = 1;
const Read: DocumentHighlightKind = 2;
const Write: DocumentHighlightKind = 3;

interface HighlightContext {
    readonly occurrenceSpan?: Readonly<Span>;
    readonly occurrenceSource?: Source;
    readonly repeatedSource?: boolean;
}

/** Resolve the current document/version using the same registry policy as References. */
export function documentHighlightsForSource(
    uri: string, position: Position, registry: DocumentRegistry
): DocumentHighlight[] {
    const document = registry.get(uri);
    if (!document) return [];
    const result = registry.getAnalysisResultForSource(uri, document.version);
    if (!result) return [];
    const occurrence = registry.getSelectedIncludeContextOption(uri, document.version)?.occurrence;
    return createDocumentHighlights(result.rootAnalysis, uri, position, registry, {
        ...(occurrence ? { occurrenceSpan: occurrence.expandedSpan } : {}),
        ...(occurrence?.source ? { occurrenceSource: occurrence.source } : {}),
        repeatedSource: registry.hasRepeatedSourceOccurrences(uri, document.version)
    });
}

/** Project existing compiler occurrence groups to the requested document only. */
export function createDocumentHighlights(
    analysis: Analysis,
    uri: string,
    position: Position,
    registry: DocumentRegistry,
    context: HighlightContext = {}
): DocumentHighlight[] {
    const { occurrenceSpan, occurrenceSource, repeatedSource } = context;
    const highlights = new Map<string, { range: Range; kind: DocumentHighlightKind }>();
    const add = (location: Location | undefined, kind: DocumentHighlightKind) => {
        if (!location) return;
        const mapped = mapLspLocation(location, registry);
        if (!mapped || mapped.uri !== uri) return;
        const { start, end } = mapped.range;
        const key = `${start.line}:${start.character}:${end.line}:${end.character}`;
        const previous = highlights.get(key);
        if (!previous) highlights.set(key, { range: mapped.range, kind });
        // Multiple expansion sites can have the same physical anchor.
        else if (previous.kind !== kind) previous.kind = Text;
    };
    const finish = () => [...highlights.values()].sort((a, b) =>
        comparePositions(a.range.start, b.range.start) || comparePositions(a.range.end, b.range.end));

    // Macro selection has the same precedence and fallback as References.
    // Macro locations do not have parser-token lexical spans. For repeated
    // executions require an exact source, rather than inventing a macro match.
    if (repeatedSource && !occurrenceSource) return [];
    const macroSource = repeatedSource ? occurrenceSource : undefined;
    const macro = lookupMacroOccurrence(analysis.macroOccurrences, uri, position, registry, macroSource);
    if (macro === AMBIGUOUS_MACRO_OCCURRENCE) return [];
    if (macro) {
        const locations = [macro.group.definition.location, ...macro.group.references.map(ref => ref.location)];
        for (const location of locations) {
            if (macroSource && (!location || mapToOriginalLocation(location).source !== macroSource)) continue;
            add(location, Text);
        }
        return finish();
    }

    const group = lookupOccurrenceGroup(analysis, uri, position, registry,
        undefined, occurrenceSpan, occurrenceSource);
    if (!group || group === AMBIGUOUS_OCCURRENCE) return [];
    for (const declaration of group.declarations) {
        if (matchesOccurrenceContext(declaration, occurrenceSpan, occurrenceSource)) add(declaration.location, Text);
    }
    for (const reference of group.references) {
        if (!matchesOccurrenceContext(reference, occurrenceSpan, occurrenceSource)) continue;
        // Operator occurrences do not have a variable access; they remain Text.
        const access = analysis.semanticContext?.symbolUsages.lookupAccess(reference)?.kind;
        add(reference.location, access === SymbolAccessKind.Read ? Read : access === SymbolAccessKind.Write ? Write : Text);
    }
    return finish();
}

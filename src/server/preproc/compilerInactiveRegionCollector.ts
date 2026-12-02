// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location } from '../core/location';
import { originalSourceFragments, type Source } from '../source/source';
import type { IncludeOccurrence } from './includeOccurrence';
import type { InactiveSourceRegion } from './inactiveSourceRegion';
import type { SwitchedComment } from './switchedComment';

/** A physical part of an actually skipped compiler range. Unlike external
 * inactivity, the lexical location still exists in the compiler input. */
export interface CompilerInactiveRegion extends InactiveSourceRegion {
    readonly kind: 'conditional' | 'switched-comment';
    readonly lexicalLocation: Location;
}

/** Project completed compiler-side inactivity onto physical source slices.
 * No evaluation, grammar reconstruction, diagnostic or LSP policy here. */
export class CompilerInactiveRegionCollector {
    collect(root: Source, conditionalLocations: readonly Location[],
        switches: readonly SwitchedComment[], occurrences: readonly IncludeOccurrence[]): readonly CompilerInactiveRegion[] {
        const ranges = [
            ...conditionalLocations.map(location => ({ kind: 'conditional' as const, location })),
            ...switches.filter(comment => !comment.result.active)
                .map(comment => ({ kind: 'switched-comment' as const, location: comment.syntax.payload }))
        ].sort((a, b) => a.location.span.start - b.location.span.start);

        const bySource = new Map<Source, IncludeOccurrence[]>();
        for (const occurrence of occurrences) {
            if (!occurrence.source) continue;
            const group = bySource.get(occurrence.source) ?? [];
            group.push(occurrence);
            bySource.set(occurrence.source, group);
        }
        // Index complete generated anchors in the final compiler coordinate
        // space, not just the portion encountered while skipping. Recursive
        // macro replacements share the outer invocation's physical anchor.
        const source = ranges[0]?.location.source;
        const generated = new Map<Source, Map<string, {start: number; end: number; disjoint: boolean}>>();
        const key = (location: Location) => `${location.span.start}:${location.span.end}`;
        if (source) {
            let offset = 0;
            for (const fragment of originalSourceFragments({source, span: {start: 0, end: source.length}})) {
                const start = offset;
                offset += fragment.text.length;
                if (!fragment.generated || fragment.location.span.start === fragment.location.span.end) continue;
                const group = generated.get(fragment.location.source)
                    ?? new Map<string, {start: number; end: number; disjoint: boolean}>();
                generated.set(fragment.location.source, group);
                const id = key(fragment.location);
                const previous = group.get(id);
                if (previous) {
                    previous.disjoint ||= previous.end !== start;
                    previous.end = offset;
                } else group.set(id, {start, end: offset, disjoint: false});
            }
        }
        const result: CompilerInactiveRegion[] = [];
        for (const range of ranges) {
            let offset = range.location.span.start;
            for (const fragment of originalSourceFragments(range.location)) {
                const start = offset;
                offset += fragment.text.length;
                if (!fragment.text.trim()) continue;
                const location = fragment.location;
                if (fragment.generated) {
                    // A partial expansion is not evidence that the whole
                    // invocation is inactive. Never mark synthetic separators
                    // or bridge disjoint output (e.g. an inserted INCLUDE).
                    const full = generated.get(location.source)?.get(key(location));
                    if (!full || full.disjoint || full.start !== start || full.end !== offset) continue;
                }
                const lexicalLocation = { source: range.location.source, span: { start, end: offset } };
                // Every real include execution has its own physical FileSource.
                // No URI-only fallback, and no context-free hint on ambiguity.
                const matches = bySource.get(location.source)?.filter(o =>
                    o.expandedSpan.start <= start && o.expandedSpan.end >= offset) ?? [];
                if (matches.length > 1 || (matches.length === 0 && location.source !== root)) continue;
                const includeOccurrenceId = matches[0]?.id;
                result.push({ kind: range.kind, location, lexicalLocation,
                    ...(includeOccurrenceId === undefined ? {} : { includeOccurrenceId }) });
            }
        }
        return result;
    }
}

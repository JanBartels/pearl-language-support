// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location } from '../core/location';
import type { Span } from '../core/span';
import type { CommentToken } from '../lexer/token';
import { FileSource } from '../source/fileSource';
import { originalSourceFragments, type Source, type SourceFragment } from '../source/source';
import type { SourceSyntaxSite } from '../source/sourceSyntaxSite';
import type { SourceSyntaxCollector } from '../parser/sourceSyntaxCollector';

interface Piece { readonly lexical: Span; readonly fragment: SourceFragment; }

/** Index a sealed compiler coordinate space once. Projection of many grammar
 * ranges does not repeatedly scan the expansion from the beginning. */
class PhysicalRangeIndex {
    private readonly pieces: Piece[] = [];

    constructor(private readonly source: Source) {
        let offset = 0;
        for (const fragment of originalSourceFragments({ source, span: { start: 0, end: source.length } })) {
            const end = offset + fragment.text.length;
            if (end > offset) this.pieces.push({ lexical: { start: offset, end }, fragment });
            offset = end;
        }
    }

    project(location: Location, exact: boolean): Location | undefined {
        if (location.source !== this.source || location.span.start >= location.span.end) return undefined;
        const { start, end } = location.span;
        let lo = 0, hi = this.pieces.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (this.pieces[mid]!.lexical.end <= start) lo = mid + 1;
            else hi = mid;
        }
        let physical: Location | undefined;
        let covered = start;
        for (let i = lo; i < this.pieces.length && covered < end; i++) {
            const { lexical, fragment } = this.pieces[i]!;
            const a = Math.max(start, lexical.start), b = Math.min(end, lexical.end);
            if (a !== covered || b <= a) return undefined;
            covered = b;
            const origin = fragment.location;
            if (!(origin.source instanceof FileSource)) return undefined;
            if (fragment.generated) {
                // Generated comments never qualify. Nor may a target start/end
                // inside a macro replacement (e.g. two statements in one macro).
                if (exact || a !== lexical.start || b !== lexical.end) return undefined;
                if (origin.span.start === origin.span.end) {
                    // Synthetic separator at an INCLUDE boundary is not text.
                    // Reject it if it would bridge to another physical source.
                    if (physical?.source !== origin.source) return undefined;
                    continue;
                }
            }
            const span = fragment.generated ? origin.span : {
                start: origin.span.start + a - lexical.start,
                end: origin.span.start + b - lexical.start
            };
            if (!physical) physical = { source: origin.source, span: { ...span } };
            else {
                if (physical.source !== origin.source || span.start < physical.span.end
                    || (exact && span.start !== physical.span.end)) return undefined;
                physical = { source: physical.source, span: { start: physical.span.start, end: span.end } };
            }
        }
        return covered === end ? physical : undefined;
    }
}

/** Join the two lexical phases and the parser, without knowing any LSP syntax.
 * External physical tokens must also survive compiler lexing as the identical
 * active comment. Internal include files enter the compiler lexer directly. */
export function collectSourceSyntaxSites(source: Source, externalSources: ReadonlySet<Source>,
    externalComments: readonly CommentToken[], compilerComments: readonly CommentToken[],
    externalDirectives: readonly Location[], compilerSyntax: SourceSyntaxCollector,
    switchedPayloads: readonly Location[]): readonly SourceSyntaxSite[] {
    const index = new PhysicalRangeIndex(source);
    const byPhysicalSource = new Map<Source, Set<string>>();
    const key = (span: Span) => `${span.start}:${span.end}`;
    for (const token of externalComments) {
        let spans = byPhysicalSource.get(token.location.source);
        if (!spans) byPhysicalSource.set(token.location.source, spans = new Set());
        spans.add(key(token.location.span));
    }
    const sites: SourceSyntaxSite[] = [];
    // External directive frames have disappeared from the compiler input.
    for (const location of externalDirectives) sites.push({ kind: 'directive', location });
    for (const lexical of compilerSyntax.directiveLocations) {
        const location = index.project(lexical, false);
        if (location) sites.push({ kind: 'directive', location });
    }
    for (const lexical of compilerSyntax.constructLocations) {
        const location = index.project(lexical, false);
        if (location) sites.push({ kind: 'construct', location });
    }
    for (const token of compilerComments) {
        if (switchedPayloads.some(payload => payload.source === token.location.source
            && payload.span.start < token.location.span.end && token.location.span.start < payload.span.end)) continue;
        const location = index.project(token.location, true);
        if (!location) continue;
        if (externalSources.has(location.source) && !byPhysicalSource.get(location.source)?.has(key(location.span))) continue;
        sites.push({ kind: 'comment', location });
    }
    return sites;
}

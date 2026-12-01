// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location } from '../core/location';
import type { Span } from '../core/span';
import { ExpandedSource } from './expandedSource';
import { FileSource } from './fileSource';
import { FragmentSource, type ExpandedFragment } from './fragmentSource';

/** One compiler coordinate space, independent of include resolution.
 * Only the unread suffix may change. The lexer retains every published
 * location (including lookahead and diagnostics); an EOF already published
 * is a real location, not a provisional insertion point.
 */
export class CompilerSource extends FragmentSource {
    private protectedEnd = 0;
    private protectedPoint = -1;
    private sealed = false;

    constructor(root: ExpandedSource) {
        super(root, root.length === 0 ? [] : [{
            text: root.text, mapping: 'direct',
            origin: { source: root, span: { start: 0, end: root.length } }
        }]);
    }

    get isSealed(): boolean { return this.sealed; }

    retainLocation(location: Location): void {
        if (location.source !== this) throw new Error('Location does not belong to this CompilerSource.');
        const { start, end } = location.span;
        this.checkOffset(start);
        this.checkOffset(end);
        if (end < start) throw new RangeError('Reversed CompilerSource location.');
        this.protectedEnd = Math.max(this.protectedEnd, end);
        // Empty spans map to the following fragment (or EOF). Protect that
        // anchor as well: inserting at its exact offset would change it.
        if (start === end) this.protectedPoint = Math.max(this.protectedPoint, start);
    }

    /** Insert a complete immutable physical source. The caller decides whether
     * line separators are needed; generated separators map to zero-width file
     * boundary anchors, never to invented physical characters. The returned
     * span includes separators and is provisional until the prefix is retained.
     */
    insertSource(offset: number, source: FileSource, separators?: {
        readonly before?: boolean;
        readonly after?: boolean;
    }): Span {
        this.checkOffset(offset);
        if (this.sealed) throw new Error('CompilerSource is sealed.');
        if (offset < this.protectedEnd || offset <= this.protectedPoint) {
            throw new RangeError('Insertion would change a retained CompilerSource location.');
        }
        if (!source.length) return { start: offset, end: offset };
        const inserted: ExpandedFragment[] = [];
        const newline = (at: number): ExpandedFragment => ({
            text: '\n', mapping: 'generated', origin: { source, span: { start: at, end: at } }
        });
        if (separators?.before) inserted.push(newline(0));
        inserted.push({
            text: source.text, mapping: 'direct',
            origin: { source, span: { start: 0, end: source.length } }
        });
        if (separators?.after) inserted.push(newline(source.length));
        const next: ExpandedFragment[] = [];
        let position = 0;
        let done = false;
        for (const fragment of this.originalFragments) {
            const end = position + fragment.text.length;
            if (!done && offset <= end) {
                const cut = offset - position;
                if (cut > 0) next.push(slice(fragment, 0, cut));
                next.push(...inserted);
                if (cut < fragment.text.length) next.push(slice(fragment, cut, fragment.text.length));
                done = true;
            } else {
                next.push(fragment);
            }
            position = end;
        }
        if (!done) next.push(...inserted); // Empty initial source.
        this.replaceFragments(next);
        return { start: offset, end: offset + source.length + Number(!!separators?.before) + Number(!!separators?.after) };
    }

    /** Finalize before handing the graph to consumers or the worker encoder. */
    seal(): void { this.sealed = true; }

    /** Reconstruct a completed compiler source at the explicit transport boundary. */
    static fromFinalFragments(root: ExpandedSource, fragments: readonly ExpandedFragment[]): CompilerSource {
        const source = new CompilerSource(root);
        let rootOffset = 0;
        for (const fragment of fragments) {
            const { origin, text, mapping } = fragment;
            const validOrigin = (origin.source === root || origin.source instanceof FileSource)
                && Number.isSafeInteger(origin.span.start) && Number.isSafeInteger(origin.span.end)
                && origin.span.start >= 0 && origin.span.end >= origin.span.start
                && origin.span.end <= origin.source.length;
            const validDirect = mapping === 'direct'
                && origin.span.end - origin.span.start === text.length
                && origin.source.getText(origin.span) === text;
            const validSeparator = mapping === 'generated' && text === '\n'
                && origin.source instanceof FileSource && origin.span.start === origin.span.end
                && (origin.span.start === 0 || origin.span.start === origin.source.length);
            if (!validOrigin || (!validDirect && !validSeparator)) {
                throw new Error('Invalid CompilerSource fragment.');
            }
            if (origin.source === root) {
                if (origin.span.start !== rootOffset) throw new Error('Invalid CompilerSource root fragment order.');
                rootOffset = origin.span.end;
            }
        }
        if (rootOffset !== root.length) throw new Error('Incomplete CompilerSource root.');
        source.replaceFragments(fragments);
        source.seal();
        return source;
    }

    private checkOffset(offset: number): void {
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > this.length) {
            throw new RangeError('Offset outside CompilerSource.');
        }
    }
}

// Only direct fragments can be split: generated separators are one character
// long and insertion offsets are integers. Direct slices remain exact even
// when their origin is a composite ExpandedSource with generated macro text.
function slice(fragment: ExpandedFragment, start: number, end: number): ExpandedFragment {
    if (start === 0 && end === fragment.text.length) return fragment;
    return {
        text: fragment.text.slice(start, end), mapping: 'direct',
        origin: { source: fragment.origin.source, span: {
            start: fragment.origin.span.start + start,
            end: fragment.origin.span.start + end
        } }
    };
}

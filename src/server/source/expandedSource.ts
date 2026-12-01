// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location } from '../core/location';
import type { Source } from './source';

import { FragmentSource, type ExpandedFragment } from './fragmentSource';
export type { ExpandedFragment } from './fragmentSource';

/** Immutable result of the external preprocessing phase. */
export class ExpandedSource extends FragmentSource {
    constructor(root: Source, fragments: readonly ExpandedFragment[]) {
        super(root, fragments);
    }
}

/** Build the output in source order, preserving origins before concatenation. */
export class ExpandedSourceBuilder {
    private readonly fragments: ExpandedFragment[] = [];
    private emittedLength = 0;

    constructor(private readonly root: Source) {}

    /** Current output offset, before a future fragment is appended. */
    get length(): number {
        return this.emittedLength;
    }

    appendOriginal(location: Location): void {
        const text = location.source.getText(location.span);
        if (text.length !== location.span.end - location.span.start) {
            throw new Error('Original fragment length does not match its source span.');
        }
        if (text.length) {
            this.fragments.push({ text, origin: location, mapping: 'direct' });
            this.emittedLength += text.length;
        }
    }

    appendExpansion(text: string, invocation: Location): void {
        if (text.length) {
            this.fragments.push({ text, origin: invocation, mapping: 'generated' });
            this.emittedLength += text.length;
        }
    }

    build(): ExpandedSource {
        return new ExpandedSource(this.root, this.fragments);
    }
}

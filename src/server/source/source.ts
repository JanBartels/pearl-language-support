// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { Span } from '../core/span';
import { Location } from '../core/location';

export interface SourceFragment {
    readonly text: string;
    readonly location: Location;
    readonly generated: boolean;
}

export interface Source {

    get uri(): string;

    get text(): string;

    get length(): number;

    getText(span?: Span): string;

    mapLocation(location: Location): Location;

    /**
     * Optional multi-origin mapping for composite sources.
     * Unlike mapLocation(), this retains every contributing source region.
     * Locations are returned in expanded-text order; they can still refer to
     * an intermediate Source and therefore require transitive mapping.
     */
    mapLocations?(location: Location): readonly Location[];

    /** Exact text pieces paired with their immediate origin, if supported. */
    sourceFragments?(location: Location): readonly SourceFragment[];

    /** Protect a published lexical location against subsequent text insertion. */
    retainLocation?(location: Location): void;
}

/** Retain macro boundaries through intermediate direct composite sources.
 * Generated pieces are opaque: their text is not a slice of the anchor.
 */
export function originalSourceFragments(location: Location): readonly SourceFragment[] {
    const pieces = location.source.sourceFragments?.(location);
    if (!pieces) {
        return [{ text: location.source.getText(location.span), location, generated: false }];
    }
    return pieces.flatMap(piece => piece.generated
        ? [piece]
        : originalSourceFragments(piece.location));
}

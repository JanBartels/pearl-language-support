// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location } from '../core/location';

/** Neutral syntax metadata of a completed translation unit. Each location
 * belongs to the exact physical Source instance, not merely its URI.
 * Comments are genuine, active physical comment tokens. Targets describe
 * complete parser productions or individual preprocessor directive frames. */
export interface SourceSyntaxSite {
    readonly kind: 'comment' | 'construct' | 'directive';
    readonly location: Location;
}

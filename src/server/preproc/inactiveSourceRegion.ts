// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location } from '../core/location';

/** Physical inactive source range, independent of preprocessing phase or LSP. */
export interface InactiveSourceRegion {
    readonly location: Location;
    /** The precise include execution in which this text was disabled. */
    readonly includeOccurrenceId?: string;
}

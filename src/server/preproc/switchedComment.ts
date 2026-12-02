// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SwitchedCommentPosition, SwitchedCommentSyntax } from '../parser/parserCompilerDirectives';

export type SwitchedCommentResult =
    | { readonly kind: 'evaluated'; readonly active: boolean }
    | { readonly kind: 'unknown' | 'not-constant' | 'unsupported-type' | 'deferred'; readonly active: false };

export interface SwitchedComment {
    readonly syntax: SwitchedCommentSyntax;
    readonly position: SwitchedCommentPosition;
    readonly result: SwitchedCommentResult;
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SemanticSymbol } from './symbol';

export enum ScopeKind {
    Module,
    Task,
    Procedure,
    Block,
    Repetition,
    /** Enclosing scope of one compiler invocation, including before MODULE. */
    TranslationUnit,
    Operator,
}

export interface Scope {

    readonly kind: ScopeKind;

    readonly parent: Scope | undefined;

    readonly symbols: readonly SemanticSymbol[];
}

/** Mutable scope during semantic analysis; SemanticContext exposes Scope. */
export interface MutableScope extends Scope {
    readonly symbols: SemanticSymbol[];
}

/** Create a scope independently of its eventual AST owner. */
export function createScope(kind: ScopeKind, parent: Scope | undefined): MutableScope {
    return { kind, parent, symbols: [] };
}

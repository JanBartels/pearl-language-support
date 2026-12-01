// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceValue } from '../core/sourceValue';
import { isDeclaredAfter } from './declarationIndex';
import type { Scope } from './scope';
import type { SemanticAnalysisState } from './semanticAnalysisState';

/**
 * Check a successfully indexed DCL against the currently indexed outer names.
 * Value/IDENT parameters are not themselves subject to this DCL rule. A DCL
 * in a nested scope must, however, also respect an outer parameter's name.
 * A negative result is provisional until the outer scopes are fully indexed.
 */
export function checkDataDeclarationShadowing(
    identifier: SourceValue<string>, state: SemanticAnalysisState
): boolean {
    return checkOuterConflict(identifier, state.dataDeclarationScopes,
        state.rejectedDataDeclarations, state);
}

/** FOR variables follow the same outer-name restriction as DCL declarations. */
export function checkLoopControlVariable(
    identifier: SourceValue<string>, state: SemanticAnalysisState
): boolean {
    return checkOuterConflict(identifier, state.loopControlScopes,
        state.rejectedLoopControlVariables, state);
}

/** Recheck after complete indexing, in the original diagnostic order. */
export function validateDataDeclarationShadowing(state: SemanticAnalysisState): void {
    for (const identifier of state.dataDeclarationScopes.keys()) {
        checkDataDeclarationShadowing(identifier, state);
    }
}

export function validateLoopControlVariables(state: SemanticAnalysisState): void {
    for (const identifier of state.loopControlScopes.keys()) {
        checkLoopControlVariable(identifier, state);
    }
}

function checkOuterConflict(
    identifier: SourceValue<string>,
    declarationScopes: ReadonlyMap<SourceValue<string>, Scope>,
    rejected: Set<SourceValue<string>>,
    state: SemanticAnalysisState
): boolean {
    // A definite conflict remains rejected. Do not emit a second diagnostic.
    if (rejected.has(identifier)) return true;
    const scope = declarationScopes.get(identifier);
    if (!scope) return false;

    const outer = state.declarationIndex.lookupInOuterScopes(scope, identifier.value,
        entry => !entry.defineDeclaration || !isDeclaredAfter(entry.name, identifier));
    if (!outer) return false;

    state.reportDuplicateDeclaration(identifier, outer);
    rejected.add(identifier);
    return true;
}

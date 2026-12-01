// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Environment } from './environment';
import type { DataObjectSymbol, SemanticSymbol } from './symbol';
import type { SemanticConstantValue } from './semanticConstantValue';
import { SymbolKind } from './symbolKind';

export function resolveSymbol(
    environment: Environment | undefined,
    name: string
): SemanticSymbol | undefined {
    return findSymbol(environment, name, false);
}

/**
 * In a required constant context RTOS-UH value parameters do not hide an
 * already declared named constant (compiler probes G02/G03/G06).
 * Keep the ordinary binding if there is no such constant, so callers can
 * distinguish an unknown name from a known but nonconstant object.
 * IDENT parameters and other nonconstant declarations are not skipped.
 * The expected constant type is checked by the caller, not by name lookup.
 */
export function resolveSymbolInConstantContext(
    environment: Environment | undefined,
    name: string,
    namedConstantValues: ReadonlyMap<DataObjectSymbol, SemanticConstantValue>
): SemanticSymbol | undefined {
    const symbol = resolveSymbol(environment, name);
    if (symbol?.kind !== SymbolKind.Parameter) {
        return symbol;
    }

    const candidate = findSymbol(environment, name, true);
    return candidate?.kind === SymbolKind.DataObject && namedConstantValues.has(candidate)
        ? candidate
        : symbol;
}

function findSymbol(
    environment: Environment | undefined,
    name: string,
    skipValueParameters: boolean,
    currentScopeOnly = false
): SemanticSymbol | undefined {

    let current = environment;

    while (current !== undefined) {

        for (const symbol of current.introducedSymbols) {

            if (symbol.name.value === name
                && (!skipValueParameters || symbol.kind !== SymbolKind.Parameter)) {
                return symbol;
            }
        }

        if (current.previous !== undefined) {
            current = current.previous;
            continue;
        }

        if (currentScopeOnly) return undefined;
        current = current.outer;
    }

    return undefined;
}

/** Lookup for declaration conflicts, without inspecting outer scopes. */
export function resolveSymbolInCurrentScope(environment: Environment, name: string): SemanticSymbol | undefined {
    return findSymbol(environment, name, false, true);
}

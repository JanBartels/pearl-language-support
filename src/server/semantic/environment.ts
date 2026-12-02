// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Scope } from './scope';
import type { OperatorOverload } from './operatorDeclarationIndex';
import type { SemanticSymbol } from './symbol';

export interface Environment {

    readonly scope: Scope;

    readonly previous: Environment | undefined;

    readonly outer: Environment | undefined;

    readonly introducedSymbols: readonly SemanticSymbol[];

    /** Separate overload namespace; never participates in ordinary name lookup. */
    readonly introducedOperator?: OperatorOverload;
}

export function introduceSymbol(environment: Environment, symbol: SemanticSymbol): Environment {
    return {
        scope: environment.scope,
        previous: environment,
        outer: environment.outer,
        introducedSymbols: [symbol]
    };
}

export function createEnvironment(scope: Scope, outer: Environment | undefined): Environment {
    return {
        scope,
        previous: undefined,
        outer,
        introducedSymbols: []
    };
}

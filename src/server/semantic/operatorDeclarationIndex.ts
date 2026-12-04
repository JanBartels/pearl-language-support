// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { OperatorDeclarationNode } from '../ast/problem/declarations/operatorDeclarationNode';
import type { SourceValue } from '../core/sourceValue';
import type { Environment } from './environment';
import type { Scope } from './scope';
import type { ProcedureParameterType, SemanticType } from './semanticType';

/** A named operand uses the same transfer attributes as a PROC parameter. */
export interface OperatorParameter extends ProcedureParameterType {
    readonly name: SourceValue<string>;
}

/** Declaration identity is independent of spelling, signature and ordinary symbols. */
export interface OperatorSignature {
    readonly name: SourceValue<string>;
    readonly parameters: readonly OperatorParameter[];
    readonly resultType: SemanticType | undefined;
}

export interface OperatorOverload extends OperatorSignature {
    readonly declaration: OperatorDeclarationNode;
    readonly scope: Scope;
}

/** Compilation-local declarations, introduced into persistent environments in source order.
 * This index does not decide which overload is applicable or diagnose duplicates. */
export class OperatorDeclarationIndex {
    private readonly declarations = new Map<OperatorDeclarationNode, OperatorOverload>();

    get(declaration: OperatorDeclarationNode): OperatorOverload | undefined {
        return this.declarations.get(declaration);
    }

    values(): IterableIterator<OperatorOverload> {
        return this.declarations.values();
    }

    introduce(
        environment: Environment,
        declaration: OperatorDeclarationNode,
        parameters: readonly ProcedureParameterType[],
        resultType: SemanticType | undefined
    ): Environment {
        // Header recovery must not manufacture overloads from missing names or
        // the unsupported grouped/extra operands that the parser diagnosed.
        if (!declaration.operator || !declaration.returnsKeyword || !declaration.resultType
            || parameters.length < 1 || parameters.length > 2
            || parameters.length !== declaration.parameters.length
            || declaration.parameters.some(p => p.identifiers?.identifiers.length !== 1)) {
            return environment;
        }
        if (this.declarations.has(declaration)) throw new Error('OPERATOR already introduced.');
        const overload: OperatorOverload = {
            declaration,
            name: declaration.operator,
            scope: environment.scope,
            parameters: parameters.map((p, i) => ({
                ...p,
                name: declaration.parameters[i]!.identifiers!.identifiers[0]!
            })),
            resultType
        };
        this.declarations.set(declaration, overload);
        return {
            scope: environment.scope,
            previous: environment,
            outer: environment.outer,
            introducedSymbols: [],
            introducedOperator: overload
        };
    }
}

/** Semantic lookup equivalence only. The original declaration and application
 * SourceValues remain the identities used for diagnostics, bindings and LSP.
 * Do not use the lexer's canonicalOperator(), which handles bracket syntax. */
function operatorLookupKey(name: string): string {
    switch (name) {
        case 'EQ': return '==';
        case 'NE': return '/=';
        case 'LT': return '<';
        case 'LE': return '<=';
        case 'GT': return '>';
        case 'GE': return '>=';
        default: return name;
    }
}

/** Collect candidates without changing the environment or selecting a winner.
 * Nearest scope first (provisional across scopes), declaration order within each scope.
 * An incomplete signature is retained for later error recovery. */
export function visibleOperatorOverloads(
    environment: Environment | undefined,
    name: string,
    arity: 1 | 2
): readonly OperatorOverload[] {
    const key = operatorLookupKey(name);
    const candidates: OperatorOverload[] = [];
    for (let scopeStart = environment; scopeStart;) {
        const local: OperatorOverload[] = [];
        let current: Environment | undefined = scopeStart;
        while (current && current.scope === scopeStart.scope) {
            const overload = current.introducedOperator;
            if (overload && operatorLookupKey(overload.name.value) === key && overload.parameters.length === arity) {
                local.push(overload);
            }
            current = current.previous ?? current.outer;
        }
        candidates.push(...local.reverse());
        scopeStart = current;
    }
    return candidates;
}

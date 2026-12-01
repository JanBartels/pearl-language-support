// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { DefineDeclarationNode } from '../ast/preproc/defineDeclarationNode';
import type { DclDeclarationSentenceNode } from '../ast/problem/declarations/dclDeclarationSentenceNode';
import type { SourceValue } from '../core/sourceValue';
import type { Scope } from './scope';
import { SymbolKind } from './symbolKind';

export interface IndexedDeclaration {
    readonly kind: SymbolKind;
    readonly name: SourceValue<string>;
    /** Syntax of a DCL, not a second representation of its semantic type/value. */
    readonly dataSentence?: DclDeclarationSentenceNode;
    readonly defineDeclaration?: DefineDeclarationNode;
}

export class DeclarationIndex {
    private readonly declarationsByScope = new Map<Scope, Map<string, IndexedDeclaration>>();

    // SPC and label precedence/linkage still belong to the regular analysis.
    // These are source-order reservations, not accepted declarations or symbols.
    private readonly reservedNamesByScope = new Map<Scope, Map<string, SourceValue<string>>>();

    reserveName(scope: Scope, name: SourceValue<string>): void {
        let names = this.reservedNamesByScope.get(scope);
        if (!names) {
            names = new Map();
            this.reservedNamesByScope.set(scope, names);
        }
        if (!names.has(name.value)) names.set(name.value, name);
    }

    lookupReservedName(scope: Scope, name: string): SourceValue<string> | undefined {
        return this.reservedNamesByScope.get(scope)?.get(name);
    }

    index(scope: Scope, declaration: IndexedDeclaration): IndexedDeclaration | undefined {
        let declarations = this.declarationsByScope.get(scope);

        if (!declarations) {
            declarations = new Map<string, IndexedDeclaration>();
            this.declarationsByScope.set(scope, declarations);
        }

        const existing = declarations.get(declaration.name.value);

        if (existing) {
            return existing;
        }

        declarations.set(declaration.name.value, declaration);
        return undefined;
    }

    lookupInScope(scope: Scope, name: string): IndexedDeclaration | undefined {
        return this.declarationsByScope.get(scope)?.get(name);
    }

    lookupInOuterScopes(scope: Scope, name: string,
        accept: (declaration: IndexedDeclaration) => boolean = () => true): IndexedDeclaration | undefined {
        let current = scope.parent;

        while (current) {
            const declaration = this.lookupInScope(current, name);

            if (declaration && accept(declaration)) {
                return declaration;
            }

            current = current.parent;
        }

        return undefined;
    }
}

/** Source-order comparison in the compiler input (macro/include origins may repeat).
 * Synthetic declarations, including builtins, are never later declarations. */
export function isDeclaredAfter(candidate: SourceValue<string>, reference: SourceValue<string>): boolean {
    const a = candidate.lexicalLocation ?? candidate.location;
    const b = reference.lexicalLocation ?? reference.location;
    return !!a && !!b && a.source === b.source && a.span.start > b.span.start;
}

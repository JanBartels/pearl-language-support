// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceOffset } from '../core/sourceOffset';
import type { SourceValue } from '../core/sourceValue';
import type { OperatorSignature } from './operatorDeclarationIndex';

export interface OperatorOccurrences {
    readonly declaration: SourceValue<string>;
    readonly declarations: readonly SourceValue<string>[];
    readonly references: readonly SourceValue<string>[];
}

/** Completed semantic decisions only. No scopes, environments or overload
 * resolution at the consumer/worker boundary. Declaration SourceValue identity
 * distinguishes overloads and repeated expansions, even at the same physical site. */
export class OperatorBindingIndex {
    readonly declarations: ReadonlyMap<SourceValue<string>, OperatorSignature>;
    readonly bindings: ReadonlyMap<SourceValue<string>, SourceValue<string>>;
    readonly occurrences: readonly OperatorOccurrences[];

    constructor(
        declarations: ReadonlyMap<SourceValue<string>, OperatorSignature> = new Map(),
        bindings: ReadonlyMap<SourceValue<string>, SourceValue<string>> = new Map()
    ) {
        this.declarations = new Map([...declarations].map(([name, signature]) => {
            if (name !== signature.name) throw new Error('Invalid operator declaration identity');
            // Deliberately project only the signature, not the live overload.
            return [name, { name, parameters: signature.parameters.map(p => ({...p})),
                resultType: signature.resultType }];
        }));
        this.bindings = new Map(bindings);
        const references = new Map<SourceValue<string>, SourceValue<string>[]>();
        for (const [site, target] of this.bindings) {
            if (!this.declarations.has(target)) throw new Error('Unknown operator binding target');
            let sites = references.get(target);
            if (!sites) references.set(target, sites = []);
            sites.push(site);
        }
        this.occurrences = [...this.declarations.keys()].map(declaration => ({
            declaration, declarations: [declaration], references: references.get(declaration) ?? []
        }));
    }

    /** Physical lookup is only a guard against ambiguous expanded positions.
     * Semantic identity is always obtained from the bound SourceValue. */
    lookupAt(position: SourceOffset): OperatorSignature | undefined {
        let match: OperatorSignature | undefined;
        for (const group of this.occurrences) {
            if (![...group.declarations, ...group.references].some(site => site.contains(position))) continue;
            if (match) return undefined;
            match = this.declarations.get(group.declaration);
        }
        return match;
    }

    lookup(site: SourceValue<unknown>): OperatorSignature | undefined {
        if (typeof site.value !== 'string') return undefined;
        const name = site as SourceValue<string>;
        return this.declarations.get(this.bindings.get(name) ?? name);
    }
}

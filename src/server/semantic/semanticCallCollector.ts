// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstNode } from '../ast/astNode';
import type { SourceValue } from '../core/sourceValue';
import { describeCallableBody, enclosingCallableBody, type CallableBodyNode } from './callableBody';
import { SemanticCallModel, type SemanticCall, type SemanticCallable, type SemanticCallForm, type SemanticCallTarget, type CallValidation } from './semanticCallModel';
import type { LocalSpecificationRelationIndex } from './localSpecificationRelation';
import { SemanticCallIndex } from './semanticCallIndex';

/** Analysis-local facts. Retain the syntax owner until completion; never export it. */
export class SemanticCallCollector {
    private readonly bodies = new Map<CallableBodyNode, SemanticCallable>();
    private readonly interfaces = new Set<SourceValue<string>>();
    private readonly facts = new Map<SourceValue<string>, { node: AstNode; form: SemanticCallForm;
        target: SemanticCallTarget; validation: CallValidation }>();
    private readonly addresses = new Set<SourceValue<string>>();

    body(node: CallableBodyNode): void {
        const descriptor = describeCallableBody(node);
        if (descriptor) this.bodies.set(node, descriptor);
    }

    record(node: AstNode, site: SourceValue<string>, form: SemanticCallForm,
        target: SemanticCallTarget, validation: CallValidation): void {
        this.facts.set(site, { node, form, target, validation });
    }

    interface(site: SourceValue<string>): void { this.interfaces.add(site); }

    procedureAddress(site: SourceValue<string>): void { this.addresses.add(site); }

    finish(relations: LocalSpecificationRelationIndex): SemanticCallIndex {
        const declarations = new Map([...this.bodies.values()].map(d => [d.declaration, d]));
        const canonical = (name: SourceValue<string>): SourceValue<string> => {
            const relation = relations.get(name);
            return relation?.kind === 'PROC' && declarations.has(relation.definition)
                ? relation.definition : name;
        };
        // A paired SPC is an alias of the body, not a second callable.
        for (const site of this.interfaces) {
            const name = canonical(site);
            if (!declarations.has(name)) {
                declarations.set(name, { kind: 'procedure', implementation: 'interface', declaration: name, start: name });
            }
        }
        const calls: SemanticCall[] = [];
        for (const [site, fact] of this.facts) {
            if (fact.form === 'function' && this.addresses.has(site)) continue;
            const owner = enclosingCallableBody(fact.node);
            const caller = owner && this.bodies.get(owner)?.declaration;
            if (owner && !caller) continue; // rejected body, not an outer caller
            let target = fact.target;
            if (target.kind === 'static') {
                const declaration = canonical(target.declaration);
                if (!declarations.has(declaration)) continue; // incomplete/rejected declaration
                target = { kind: 'static', declaration };
            }
            calls.push({ caller, site, form: fact.form, target, validation: fact.validation });
        }
        return new SemanticCallIndex(new SemanticCallModel(declarations.values(), calls));
    }
}

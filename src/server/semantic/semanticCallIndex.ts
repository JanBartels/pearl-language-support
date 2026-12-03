// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceValue } from '../core/sourceValue';
import { SemanticCallModel, type CallableIdentity, type SemanticCall, type SemanticCallable } from './semanticCallModel';

/** Indexed projection of completed facts. No lexical lookup or target inference. */
export class SemanticCallIndex {
    private readonly declarations = new Map<CallableIdentity, SemanticCallable>();
    private readonly sites = new Map<SourceValue<string>, SemanticCall>();
    private readonly byCaller = new Map<CallableIdentity, SemanticCall[]>();
    private readonly byTarget = new Map<CallableIdentity, SemanticCall[]>();

    constructor(readonly model: SemanticCallModel = new SemanticCallModel()) {
        for (const callable of model.callables) this.declarations.set(callable.declaration, callable);
        for (const call of model.calls) {
            this.sites.set(call.site, call);
            if (call.caller) this.append(this.byCaller, call.caller, call);
            if (call.target.kind === 'static') this.append(this.byTarget, call.target.declaration, call);
        }
    }

    private append(index: Map<CallableIdentity, SemanticCall[]>, key: CallableIdentity, call: SemanticCall): void {
        let calls = index.get(key);
        if (!calls) index.set(key, calls = []);
        calls.push(call);
    }

    callable(identity: CallableIdentity): SemanticCallable | undefined { return this.declarations.get(identity); }
    atSite(site: SourceValue<string>): SemanticCall | undefined { return this.sites.get(site); }
    outgoing(caller: CallableIdentity): readonly SemanticCall[] { return this.byCaller.get(caller) ?? []; }
    incoming(target: CallableIdentity): readonly SemanticCall[] { return this.byTarget.get(target) ?? []; }
}

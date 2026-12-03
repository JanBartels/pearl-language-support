// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceValue } from '../core/sourceValue';

/** Identity is the declaration SourceValue in one translation-unit analysis.
 * Neither spelling nor a physical location identifies an expanded declaration. */
export type CallableIdentity = SourceValue<string>;

export type SemanticCallable =
    | {
        readonly kind: 'procedure' | 'operator' | 'task';
        readonly declaration: CallableIdentity;
        readonly implementation: 'body';
        /** Independent anchors: a body may cross physical INCLUDE boundaries. */
        readonly start: SourceValue<string>;
        readonly end?: SourceValue<string>;
    }
    | {
        readonly kind: 'procedure';
        readonly declaration: CallableIdentity;
        /** SPC PROC/ENTRY without a paired local definition. Not a known body. */
        readonly implementation: 'interface';
        readonly start: SourceValue<string>;
        readonly end?: SourceValue<string>;
    };

/** Invocation syntax and dispatch are independent (e.g. CALL or function
 * expression can both dispatch through REF PROC). */
export type SemanticCallForm = 'statement' | 'function' | 'operator';

export type SemanticCallTarget =
    | { readonly kind: 'static'; readonly declaration: CallableIdentity }
    | {
        readonly kind: 'indirect';
        /** Declaration of the reference storage, when known, NOT a callee. */
        readonly reference?: SourceValue<string>;
    }
    | { readonly kind: 'builtin'; readonly name: string }
    | { readonly kind: 'unresolved'; readonly reason: 'unknown' | 'ambiguous' | 'not-callable' };

/** Result of the actual semantic check, not a proof of runtime execution.
 * A failed check can also mean incomplete typing/recovery. */
export type CallValidation = 'accepted' | 'notAccepted' | 'unchecked';

export interface SemanticCall {
    /** Undefined for a recorded call without an enclosing executable body. */
    readonly caller: CallableIdentity | undefined;
    readonly site: SourceValue<string>;
    readonly form: SemanticCallForm;
    readonly target: SemanticCallTarget;
    readonly validation: CallValidation;
}

function sameCallable(a: SemanticCallable, b: SemanticCallable): boolean {
    return a.kind === b.kind && a.implementation === b.implementation
        && a.start === b.start && a.end === b.end;
}

function sameTarget(a: SemanticCallTarget, b: SemanticCallTarget): boolean {
    switch (a.kind) {
        case 'static': return b.kind === a.kind && a.declaration === b.declaration;
        case 'indirect': return b.kind === a.kind && a.reference === b.reference;
        case 'builtin': return b.kind === a.kind && a.name === b.name;
        case 'unresolved': return b.kind === a.kind && a.reason === b.reason;
    }
}

/** Completed facts only. No AST nodes, scopes, environments, live symbols,
 * LSP types or duplicated signatures. Grouping and lookup belong to the
 * subsequent call index; the maps below are only construction-time checks. */
export class SemanticCallModel {
    readonly callables: readonly SemanticCallable[];
    readonly calls: readonly SemanticCall[];

    constructor(callables: Iterable<SemanticCallable> = [], calls: Iterable<SemanticCall> = []) {
        const declarations = new Map<CallableIdentity, SemanticCallable>();
        for (const callable of callables) {
            const previous = declarations.get(callable.declaration);
            if (previous) {
                if (!sameCallable(previous, callable)) throw new Error('Conflicting callable declaration');
                continue;
            }
            declarations.set(callable.declaration, { ...callable });
        }
        const sites = new Map<SourceValue<string>, SemanticCall>();
        for (const call of calls) {
            if (call.caller !== undefined && declarations.get(call.caller)?.implementation !== 'body') {
                throw new Error('Unknown or non-body caller');
            }
            if (call.target.kind === 'static') {
                const target = declarations.get(call.target.declaration);
                if (!target || target.kind !== (call.form === 'operator' ? 'operator' : 'procedure')) {
                    throw new Error('Invalid static call target');
                }
            } else if (call.form === 'operator' && call.target.kind !== 'unresolved') {
                throw new Error('Operator invocation requires a user-defined overload or unresolved target');
            }
            if (call.target.kind === 'unresolved' && call.validation === 'accepted') {
                throw new Error('Unresolved call cannot be accepted');
            }
            const previous = sites.get(call.site);
            if (previous) {
                if (previous.caller !== call.caller || previous.form !== call.form
                    || previous.validation !== call.validation || !sameTarget(previous.target, call.target)) {
                    throw new Error('Conflicting semantic call at the same SourceValue');
                }
                continue;
            }
            sites.set(call.site, { ...call, target: { ...call.target } });
        }
        this.callables = [...declarations.values()];
        this.calls = [...sites.values()];
    }
}

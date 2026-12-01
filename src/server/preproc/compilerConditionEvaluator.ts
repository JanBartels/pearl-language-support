// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { CompilerConditionSyntax } from '../parser/preproc/compilerConditionParser';
import type { EarlySemanticPass } from '../semantic/earlySemanticPass';

/** Recovery selects the first branch, but must never masquerade as success. */
export type CompilerConditionResult =
    | { readonly kind: 'evaluated'; readonly active: boolean }
    | { readonly kind: 'error'; readonly active: true };

/** No conditional stack, no source control, no independent constant table.
 * Call once, in source order, only when the enclosing branch is active.
 * Undefined syntax denotes an already diagnosed parser error.
 */
export class CompilerConditionEvaluator {
    constructor(private readonly early: EarlySemanticPass) {}

    evaluate(condition: CompilerConditionSyntax | undefined): CompilerConditionResult {
        if (!condition) return { kind: 'error', active: true };
        if (condition.kind === 'if') {
            const result = this.early.evaluateCompilerConditionExpression(condition.expression, condition.keyword);
            return result ? { kind: 'evaluated', active: result.value.value !== 0n }
                : { kind: 'error', active: true };
        }
        const lookup = this.early.lookupConstant(condition.identifier.value);
        if (lookup.kind === 'deferred') {
            this.early.state.reportDeferredCompilerConstant(condition.identifier);
            return { kind: 'error', active: true };
        }
        // Unlike arithmetic IF, existence tests accept all supported named
        // constant types, and unknown/nonconstant names are not errors.
        const exists = lookup.kind === 'constant';
        if (exists) this.early.state.bind(condition.identifier, lookup.symbol);
        return { kind: 'evaluated', active: condition.kind === 'ifdef' ? exists : !exists };
    }
}

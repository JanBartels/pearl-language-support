// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { EarlySemanticPass } from '../semantic/earlySemanticPass';
import { SemanticConstantKind } from '../semantic/semanticConstantValue';
import { SemanticTypeKind } from '../semantic/semanticType';
import type { SwitchedCommentResult } from './switchedComment';
import type { SwitchedCommentSyntax } from '../parser/parserCompilerDirectives';

/** RTOS-UH 5.2.4: signed 16-bit named constant > 0, not IF's nonzero rule.
 * BIT/CHAR storage interpretation beyond the verified E06/F09 cases is provisional. */
export class SwitchedCommentEvaluator {
    constructor(private readonly early: EarlySemanticPass) {}

    evaluate(syntax: SwitchedCommentSyntax): SwitchedCommentResult {
        const lookup = this.early.lookupConstant(syntax.identifier.value);
        if (lookup.kind !== 'constant') {
            if (lookup.kind === 'deferred') this.early.state.reportDeferredCompilerConstant(syntax.identifier);
            return { kind: lookup.kind, active: false };
        }
        const type = this.early.state.resolveUnderlyingType(lookup.symbol.type);
        const value = lookup.value;
        let word: bigint | undefined;
        if (type?.kind === SemanticTypeKind.Fixed && (type.precision ?? 15) === 15 && value.kind === SemanticConstantKind.Fixed) {
            word = value.value;
        } else if (type?.kind === SemanticTypeKind.Bit && (type.length ?? 1) >= 1 && (type.length ?? 1) <= 16
            && value.kind === SemanticConstantKind.Bit && value.bits.length <= (type.length ?? 1)) {
            word = BigInt.asIntN(16, BigInt('0b' + value.bits.padEnd(16, '0')));
        } else if (type?.kind === SemanticTypeKind.Character && (type.length ?? 1) === 1
            && value.kind === SemanticConstantKind.Character && value.value.length === 1
            && value.value.charCodeAt(0) <= 255) {
            word = BigInt.asIntN(16, BigInt(value.value.charCodeAt(0)) << 8n);
        }
        if (word === undefined) return { kind: 'unsupported-type', active: false };
        this.early.state.bind(syntax.identifier, lookup.symbol);
        return { kind: 'evaluated', active: word > 0n };
    }
}

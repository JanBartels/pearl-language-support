// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { CompilerConstantExpressionNode } from '../ast/preproc/compilerConstantExpressionNode';
import type { AstNode } from '../ast/astNode';
import type { ConstantFixedExpressionNode } from '../ast/problem/expressions/constantFixedExpressionNode';
import type { SourceValue } from '../core/sourceValue';
import type { Environment } from './environment';
import { SemanticConstantKind, type FixedConstantValue } from './semanticConstantValue';
import { SemanticTypeKind, type FixedType } from './semanticType';

export interface CompilerConstantExpressionEvaluatorContext {
    evaluateConstantFixedExpression(expression: ConstantFixedExpressionNode, environment: Environment): bigint | undefined;
    recordConstantFixedValue(node: AstNode, value: bigint): void;
    reportCompilerConstantOutOfRange(source: SourceValue<string>, value: bigint): void;
}

export interface EvaluatedCompilerConstant {
    readonly value: FixedConstantValue;
    readonly type: FixedType;
}

/** UH 5.2.1: xcompconstexpression adds one comparison to the existing
 * FIXED arithmetic. It selects a type by the final numeric value, not by
 * the widths of its operands. No symbol is introduced here.
 */
export class CompilerConstantExpressionEvaluator {
    constructor(private readonly context: CompilerConstantExpressionEvaluatorContext) {}

    evaluate(expression: CompilerConstantExpressionNode, environment: Environment,
        source: SourceValue<string>): EvaluatedCompilerConstant | undefined {
        const left = this.context.evaluateConstantFixedExpression(expression.left, environment);
        if (left === undefined) return undefined;
        let value = left;
        if (expression.operator) {
            if (!expression.right) return undefined;
            const right = this.context.evaluateConstantFixedExpression(expression.right, environment);
            if (right === undefined) return undefined;
            switch (expression.operator.value) {
                case '>': value = left > right ? 1n : 0n; break;
                case '==': value = left === right ? 1n : 0n; break;
                case '\\=': value = left !== right ? 1n : 0n; break;
                default: return undefined;
            }
        } else if (expression.right) {
            return undefined;
        }

        // The handbook specifies FIXED(15) or FIXED(31). Until overflow
        // behavior of the original compiler is measured, use exact bigint
        // arithmetic and reject a final value that fits neither type.
        if (value < -2147483648n || value > 2147483647n) {
            this.context.reportCompilerConstantOutOfRange(source, value);
            return undefined;
        }
        const precision = value >= -32768n && value <= 32767n ? 15 : 31;
        this.context.recordConstantFixedValue(expression, value);
        return {
            value: { kind: SemanticConstantKind.Fixed, value },
            type: { kind: SemanticTypeKind.Fixed, precision }
        };
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../parserDiagnosticCode';
import { ParserBase } from '../parserBase';
import { ConstantFixedExpressionParser } from '../problem/expressions/constantFixedExpressionParser';
import { CompilerConstantExpressionNode } from '../../ast/preproc/compilerConstantExpressionNode';
import { ConstantFixedExpressionNode } from '../../ast/problem/expressions/constantFixedExpressionNode';
import { ConstantFixedFactorNode } from '../../ast/problem/expressions/constantFixedFactorNode';
import { ConstantFixedTermNode } from '../../ast/problem/expressions/constantFixedTermNode';
import { AstNode } from '../../ast/astNode';

/** RTOS-UH 5.2.1: xconstexpression plus one optional outer comparison.
 * Reuse the regular FIXED grammar, then reject its extra productions here.
 * This is syntax validation, not constant evaluation.
 */
export class CompilerConstantExpressionParser extends ParserBase {
    override parse(): CompilerConstantExpressionNode | undefined {
        const checkpoint = this.problemCheckpoint();
        const left = this.parseArithmetic();
        if (!left) return undefined;
        this.skipTrivia();
        const comparison = this.acceptOperator(['>', '==', '\\=']);
        const right = comparison ? this.parseArithmetic() : undefined;
        if (comparison && !right) return undefined;
        if (this.hasProblemsSince(checkpoint)) return undefined;
        return new CompilerConstantExpressionNode(left, comparison ? this.tokenValue(comparison) : undefined, right);
    }

    private parseArithmetic(): ConstantFixedExpressionNode | undefined {
        const checkpoint = this.problemCheckpoint();
        const expression = new ConstantFixedExpressionParser(this.context).parse();
        if (!expression) {
            if (!this.hasProblemsSince(checkpoint)) this.problems.error(this.location(), 'Expected a compiler constant expression.', { code: ParserDiagnosticCode.ExpectedCompilerConstantExpression });
            return undefined;
        }
        if (!this.hasProblemsSince(checkpoint)) this.validateArithmetic(expression);
        return this.hasProblemsSince(checkpoint) ? undefined : expression;
    }

    private validateArithmetic(node: AstNode): void {
        if (node instanceof ConstantFixedTermNode) {
            for (const tail of node.tails) {
                if (tail.operator.value !== '*') this.problems.error(tail.operator.location!,
                    `Operator '${tail.operator.value}' is not permitted in a compiler constant expression.`,
                    { code: ParserDiagnosticCode.InvalidCompilerConstantOperator });
            }
        } else if (node instanceof ConstantFixedFactorNode) {
            if (node.fit) this.problems.error(node.fit.keyword.location!, 'FIT is not permitted in a compiler constant expression.', { code: ParserDiagnosticCode.InvalidCompilerConstantOperator });
            if (node.operand.kind === 'toFixedCharacter' || node.operand.kind === 'toFixedBit') {
                this.problems.error(node.operand.keyword.location!, 'TOFIXED is not permitted in a compiler constant expression.', { code: ParserDiagnosticCode.InvalidCompilerConstantOperator });
            }
        }
        for (const child of node.getChildren()) this.validateArithmetic(child);
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { ExpressionNode } from '../../../ast/problem/expressions/expressionNode';
import { DyadicExpressionNode } from '../../../ast/problem/expressions/dyadicExpressionNode';
import { MonadicExpressionNode } from '../../../ast/problem/expressions/monadicExpressionNode';
import { TryExpressionNode } from '../../../ast/problem/expressions/tryExpressionNode';
import { ParenthesizedExpressionNode } from '../../../ast/problem/expressions/parenthesizedExpressionNode';
import { LiteralExpressionNode } from '../../../ast/problem/expressions/literalExpressionNode';
import { ParserBase } from '../../parserBase';
import { Token, TokenKind } from '../../../lexer/token';
import { SourceValue } from '../../../core/sourceValue';
import { NameExpressionParser } from './nameExpressionParser';
import { ClockConstantTailParser } from './clockConstantTailParser';
import { DurationConstantTailParser } from './durationConstantTailParser';
import { MONADIC_WORD_OPERATORS, isMonadicWordOperator } from './monadicOperators';

/** Operator ranks from PEARL 90, section 6.1.3, Table 6.10.
 * Larger binding power means higher precedence. Rank 1 associates to the
 * right, while ranks 2-7 associate to the left. Syntax only, no type checks.
 */
const DYADIC_OPERATORS: ReadonlyMap<string, { power: number; rightAssociative: boolean }> =
    new Map<string, { power: number; rightAssociative: boolean }>([
        ...['**', 'FIT', 'LWB', 'UPB'].map(op => [op, { power: 7, rightAssociative: true }] as const),
        ...['*', '/', '><', '//', 'REM', 'CAT'].map(op => [op, { power: 6, rightAssociative: false }] as const),
        ...['+', '-', '<>', 'SHIFT', 'CSHIFT'].map(op => [op, { power: 5, rightAssociative: false }] as const),
        ...['<', '>', '<=', '>=', 'LT', 'GT', 'LE', 'GE'].map(op => [op, { power: 4, rightAssociative: false }] as const),
        ...['==', '/=', 'IS', 'ISNT', 'EQ', 'NE'].map(op => [op, { power: 3, rightAssociative: false }] as const),
        ['AND', { power: 2, rightAssociative: false }],
        ...['OR', 'EXOR'].map(op => [op, { power: 1, rightAssociative: false }] as const)
    ]);

/** First vertical slice of the general expression grammar.
 * A deliberate standalone parser: statement token preservation and the
 * constant-FIXED-expression grammar are not changed in this milestone.
 * Unimplemented forms (e.g. IF expressions)
 * are not silently consumed or guessed.
 */
export class ExpressionParser extends ParserBase {
    override parse(): ExpressionNode | undefined {
        return this.parseWithMinimumPower(1);
    }

    private parseWithMinimumPower(minimumPower: number): ExpressionNode | undefined {
        let left = this.parseMonadicOrOperand();
        if (!left) return undefined;

        while (true) {
            this.skipProductionTrivia();
            const operator = DYADIC_OPERATORS.get(this.tokenText());
            if (!operator || operator.power < minimumPower
                || !(this.isOperator(this.tokenText()) || this.isKeyword(this.tokenText()))) {
                break;
            }

            const operatorToken = this.current();
            this.next();
            this.skipProductionTrivia();
            // RTOS-UH requires parentheses around a negative SHIFT distance:
            // B SHIFT (-2), not B SHIFT -2. The PEARL 90 report permits
            // the latter, so this is an intentional dialect restriction.
            if (this.tokenText(operatorToken) === 'SHIFT' && this.isOperator('-')) {
                this.problems.error(this.location(),
                    "A negative SHIFT distance must be enclosed in parentheses (e.g., SHIFT (-2)).",
                    { code: ParserDiagnosticCode.UnparenthesizedNegativeShift });
            }
            const right = this.parseWithMinimumPower(
                operator.rightAssociative ? operator.power : operator.power + 1
            );
            if (!right) {
                this.problems.error(this.location(),
                    `Expected an expression after '${this.tokenText(operatorToken)}'.`,
                    { code: ParserDiagnosticCode.ExpectedExpression });
            }
            left = new DyadicExpressionNode(left, this.tokenValue(operatorToken), right);
            if (!right) break;
        }
        return left;
    }

    private parseMonadicOrOperand(): ExpressionNode | undefined {
        this.skipProductionTrivia();
        if (this.isKeyword('TRY')) {
            const keyword = this.tokenValue(this.current());
            this.next();
            const sema = new NameExpressionParser(this.context).parse();
            if (!sema) this.problems.error(this.location(), 'Expected a SEMA name after TRY.', { code: ParserDiagnosticCode.ExpectedSemaName });
            return new TryExpressionNode(keyword, sema);
        }
        // A non-reserved operator name followed by (...) may also be the
        // name of a user procedure.  Keep the syntax neutral and leave the
        // precedence between a declared symbol and an intrinsic operator
        // to semantic resolution.  Unparenthesized forms remain operators.
        const namedCall = this.isParenthesizedOperatorName();
        const operator = this.acceptOperator(['+', '-'])
            ?? (namedCall ? undefined : this.acceptKeyword(MONADIC_WORD_OPERATORS));
        if (operator) {
            // Sign operators bind less strongly than ** (so -A**B means
            // -(A**B)). Named monadic conversions bind before FIT/UPB etc.:
            // ROUND(F) FIT 1(31) means (ROUND(F)) FIT 1(31).
            const operand = this.parseWithMinimumPower(
                this.tokenText(operator) === '+' || this.tokenText(operator) === '-' ? 7 : 8);
            if (!operand) {
                this.problems.error(this.location(),
                    `Expected an operand after '${this.tokenText(operator)}'.`,
                    { code: ParserDiagnosticCode.ExpectedOperand });
            }
            return new MonadicExpressionNode(this.tokenValue(operator), operand);
        }

        const token = this.current();
        if (this.isKeyword('NIL')) {
            this.next();
            return new LiteralExpressionNode(this.tokenValue(token));
        }
        if (this.isKeyword('IF')) {
            this.problems.error(this.location(),
                'RTOS-UH does not support conditional IF expressions.',
                { code: ParserDiagnosticCode.ConditionalExpressionNotSupported });
            return undefined;
        }
        if (this.isNumberLiteral()) {
            this.next();
            const value = this.tokenValue(token);
            const integer = this.tokenKind(token) === TokenKind.IntegerLiteral;
            this.skipProductionTrivia();
            // Reuse the existing temporal-constant tail parsers from INIT.
            // The first numeric token belongs to the same expression and is
            // consumed exactly once; do not reinterpret arbitrary expressions.
            if (integer && this.beginsClockTail()) {
                return new ClockConstantTailParser(this.context).parseTail(value);
            }
            if (this.isKeyword(['HRS', 'MIN', 'SEC'])) {
                return new DurationConstantTailParser(this.context).parseTail({
                    value, integer
                });
            }
            return this.parseLiteral(value, true);
        }
        if (this.isStringLiteral() || this.isBitLiteral()) {
            this.next();
            return new LiteralExpressionNode(this.tokenValue(token));
        }

        if (this.isOperator('(')) {
            const opening = this.tokenValue(this.current());
            this.next();
            const expression = this.parseWithMinimumPower(1);
            if (!expression) {
                this.problems.error(this.location(), "Expected an expression after '('.", { code: ParserDiagnosticCode.ExpectedExpression });
            }
            this.skipProductionTrivia();
            const closingToken = this.acceptOperator(')');
            if (!closingToken) {
                this.problems.error(this.location(), "Expected ')' after expression.", { code: ParserDiagnosticCode.ExpectedClosingParenthesis });
            }
            return new ParenthesizedExpressionNode(opening, expression,
                closingToken ? this.tokenValue(closingToken) : undefined);
        }

        const identifier = this.acceptIdentifier();
        if (identifier) {
            return new NameExpressionParser(this.context).parseAfterIdentifier(identifier);
        }
        return undefined;
    }

    private isParenthesizedOperatorName(): boolean {
        if (!this.isIdentifier() || !isMonadicWordOperator(this.tokenText())) return false;
        let offset = 1;
        let next = this.context.stream.peek(offset);
        while (next.kind === TokenKind.Newline || next.kind === TokenKind.Comment) {
            next = this.context.stream.peek(++offset);
        }
        return next.kind === TokenKind.Operator && this.tokenText(next) === '(';
    }

    /** Distinguish CLOCK (12:30:00) from a CASE selection range (1:5).
     * Inspect only the token pattern, without consuming or parsing a second
     * expression. The tail parser handles the remaining CLOCK grammar.
     */
    private beginsClockTail(): boolean {
        let offset = 0;
        const nextSignificant = (): Token => {
            let token = this.context.stream.peek(offset);
            while (token.kind === TokenKind.Newline || token.kind === TokenKind.Comment) {
                offset++;
                token = this.context.stream.peek(offset);
            }
            return token;
        };
        const firstColon = nextSignificant();
        if (firstColon.kind !== TokenKind.Operator || this.tokenText(firstColon) !== ':') {
            return false;
        }
        offset++;
        const minutes = nextSignificant();
        if (minutes.kind !== TokenKind.IntegerLiteral) return false;
        offset++;
        const secondColon = nextSignificant();
        return secondColon.kind === TokenKind.Operator && this.tokenText(secondColon) === ':';
    }

    private parseLiteral(
        literal: SourceValue<string>,
        numeric: boolean
    ): LiteralExpressionNode {
        if (!numeric) return new LiteralExpressionNode(literal);
        this.skipProductionTrivia();
        // Optional precision on numeric literals, e.g. 1(31) or 1.5(55).
        const opening = this.acceptOperator('(');
        if (!opening) return new LiteralExpressionNode(literal);
        this.skipProductionTrivia();
        const precisionToken = this.acceptIntegerLiteral();
        if (!precisionToken) {
            this.problems.error(this.location(), 'Expected the precision of the numeric literal.', { code: ParserDiagnosticCode.ExpectedLiteralPrecision });
        }
        this.skipProductionTrivia();
        const closing = this.acceptOperator(')');
        if (!closing) {
            this.problems.error(this.location(), "Expected ')' after numeric literal precision.", { code: ParserDiagnosticCode.ExpectedClosingParenthesis });
        }
        return new LiteralExpressionNode(
            literal,
            precisionToken ? this.tokenValue(precisionToken) : undefined,
            this.tokenValue(opening),
            closing ? this.tokenValue(closing) : undefined
        );
    }
}

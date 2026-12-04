// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { OperatorDeclarationNode } from '../../../ast/problem/declarations/operatorDeclarationNode';
import { ParserBase } from '../../parserBase';
import { FormalParameterListParser } from './formalParameterListParser';
import { ProblemDataTypeParser } from '../types/problemDataTypeParser';
import { BodyParser } from '../statements/bodyParser';

const operatorNames = ['+', '-', '*', '**', '/', '//', '==', '/=', '<=', '>=', '<', '>', '<>', '><'];

export class OperatorDeclarationParser extends ParserBase {
    override parse(): OperatorDeclarationNode | undefined {
        this.skipTrivia();
        const keyword = this.acceptKeyword('OPERATOR');
        if (!keyword) return undefined;
        this.skipTrivia();
        const operator = this.acceptOperator(operatorNames) ?? this.acceptIdentifier();
        if (!operator) {
            this.problems.error(this.location(), 'Expected an operator name after OPERATOR.', { code: ParserDiagnosticCode.ExpectedOperatorName });
            this.synchronize(['(', 'RETURNS', ';', 'END', 'MODEND']);
        }
        this.skipTrivia();
        if (!this.isOperator('(')) this.problems.error(this.location(), "Expected '(' after operator name.", { code: ParserDiagnosticCode.ExpectedOperatorParameterList });
        const parameters = new FormalParameterListParser(this.context).parseList();
        const count = parameters.reduce((n, p) => n + (p.identifiers?.identifiers.length ?? 1), 0);
        if (count < 1 || count > 2 || parameters.some(p => p.identifiers?.identifiers.length !== 1)) {
            this.problems.error(this.location(keyword), 'OPERATOR requires one or two named parameters.', { code: ParserDiagnosticCode.InvalidOperatorParameterCount });
        }
        this.skipTrivia();
        const returns = this.expectKeyword('RETURNS', 'Expected RETURNS in OPERATOR declaration.');
        let resultType;
        if (returns) {
            this.expectLeftParenthesis("Expected '(' after RETURNS.");
            resultType = new ProblemDataTypeParser(this.context).parse();
            if (!resultType) this.problems.error(this.location(), 'Expected an operator result type.', { code: ParserDiagnosticCode.ExpectedOperatorResultType });
            if (!this.expectRightParenthesis("Expected ')' after result type.")) {
                this.synchronize([')', ';', 'END', 'MODEND']);
                this.acceptRightParenthesis();
            }
        }
        if (!this.expectSemicolon("Expected ';' after OPERATOR declaration.")) {
            this.synchronize([';', 'DCL', 'DECLARE', 'SPC', 'SPECIFY', 'BEGIN', 'RETURN', 'END', 'MODEND']);
            this.acceptSemicolon();
        }
        const keywordValue = this.tokenValue(keyword);
        this.context.semanticEvents?.enterOperator({ keyword: keywordValue, parameters });
        const body = new BodyParser(this.context).parseBody();
        this.skipTrivia();
        const end = this.expectKeyword('END', "Expected 'END' after OPERATOR body.");
        if (end) this.expectSemicolon("Expected ';' after OPERATOR END.");
        const node = new OperatorDeclarationNode(keywordValue, operator ? this.tokenValue(operator) : undefined,
            parameters, returns ? this.tokenValue(returns) : undefined, resultType,
            body, end ? this.tokenValue(end) : undefined);
        this.context.semanticEvents?.leaveScope(node);
        return node;
    }
}

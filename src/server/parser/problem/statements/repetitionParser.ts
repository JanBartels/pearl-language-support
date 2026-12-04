// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { SourceValue } from "../../../core/sourceValue";
import { RepetitionNode } from "../../../ast/problem/statements/repetitionNode";
import { RepetitionForClauseNode } from "../../../ast/problem/statements/repetitionForClauseNode";
import { RepetitionExpressionClauseNode } from
    "../../../ast/problem/statements/repetitionExpressionClauseNode";
import { ParserBase } from "../../parserBase";
import { StatementExpressionParser } from "../expressions/statementExpressionParser";
import { BodyParser } from "./bodyParser";

const CLAUSE_ORDER: Readonly<Record<string, number>> = {
    FOR: 0,
    FROM: 1,
    BY: 2,
    TO: 3,
    WHILE: 4
};

const HEADER_KEYWORDS = ["FOR", "FROM", "BY", "TO", "WHILE"] as const;

/**
 * Parses the complete repetition header structure. Each expression clause
 * uses the shared expression grammar while retaining its original tokens.
 */
export class RepetitionParser extends ParserBase {

    override parse(): RepetitionNode | undefined {
        this.skipTrivia();
        if (!this.isKeyword([...HEADER_KEYWORDS, "REPEAT"])) {
            return undefined;
        }

        const header: SourceValue<string>[] = [];
        let forClause: RepetitionForClauseNode | undefined;
        let fromClause: RepetitionExpressionClauseNode | undefined;
        let byClause: RepetitionExpressionClauseNode | undefined;
        let toClause: RepetitionExpressionClauseNode | undefined;
        let whileClause: RepetitionExpressionClauseNode | undefined;
        let lastOrder = -1;
        let repeatKeyword: SourceValue<string> | undefined;

        while (!this.eof()) {
            this.skipTrivia();

            const repeat = this.acceptKeyword("REPEAT");
            if (repeat) {
                repeatKeyword = this.tokenValue(repeat);
                break;
            }

            if (this.eof() || this.isHeaderBoundary()) {
                this.problems.error(this.location(), "Expected 'REPEAT' in repetition.", { code: ParserDiagnosticCode.ExpectedRepeat });
                return undefined;
            }

            if (!this.isKeyword(HEADER_KEYWORDS)) {
                this.problems.error(this.location(),
                    `Unexpected '${this.tokenText()}' in repetition header.`,
                    { code: ParserDiagnosticCode.UnexpectedRepetitionHeaderToken });
                header.push(this.tokenValue(this.current()));
                this.next();
                continue;
            }

            const keywordToken = this.current();
            const keyword = this.tokenText(keywordToken) as keyof typeof CLAUSE_ORDER;
            const order = CLAUSE_ORDER[keyword]!;

            if (order <= lastOrder) {
                this.problems.error(this.location(),
                    `Repetition clause '${keyword}' is repeated or out of order.`,
                    { code: ParserDiagnosticCode.InvalidRepetitionClauseOrder });
            }
            lastOrder = Math.max(lastOrder, order);
            this.next();
            const keywordValue = this.tokenValue(keywordToken);
            header.push(keywordValue);

            if (keyword === "FOR") {
                this.skipTrivia();
                const variable = this.acceptIdentifier();
                if (!variable) {
                    this.problems.error(this.location(), "Expected a control variable after 'FOR'.", { code: ParserDiagnosticCode.ExpectedControlVariable });
                } else {
                    header.push(this.tokenValue(variable));
                }

                if (!forClause) {
                    forClause = new RepetitionForClauseNode(
                        keywordValue,
                        variable ? this.tokenValue(variable) : undefined
                    );
                }
                continue;
            }

            const buffered = new StatementExpressionParser(this.context).parseUntil(
                [...HEADER_KEYWORDS, "REPEAT"], `${keyword} expression`
            );
            header.push(...buffered.values);
            const expression = buffered.expression;
            const clause = new RepetitionExpressionClauseNode(
                keywordValue, buffered.values, expression
            );

            switch (keyword) {
                case "FROM":
                    fromClause ??= clause;
                    break;
                case "BY":
                    byClause ??= clause;
                    break;
                case "TO":
                    toClause ??= clause;
                    break;
                case "WHILE":
                    whileClause ??= clause;
                    break;
            }
        }

        if (!repeatKeyword) {
            this.problems.error(this.location(), "Expected 'REPEAT' in repetition.", { code: ParserDiagnosticCode.ExpectedRepeat });
            return undefined;
        }

        this.context.semanticEvents?.enterRepetition(forClause?.variable);
        const body = new BodyParser(this.context).parseBody();
        this.skipTrivia();
        const end = this.acceptKeyword("END");

        if (!end) {
            this.problems.error(this.location(), "Expected 'END' after REPEAT body.", { code: ParserDiagnosticCode.ExpectedBodyEnd });
        }

        this.skipTrivia();
        const identifier = end ? this.acceptIdentifier() : undefined;

        if (end) {
            this.expectSemicolon("Expected ';' after repetition END.");
        }

        const node = new RepetitionNode(
            header,
            forClause,
            fromClause,
            byClause,
            toClause,
            whileClause,
            repeatKeyword,
            body,
            end ? this.tokenValue(end) : undefined,
            identifier ? this.tokenValue(identifier) : undefined
        );
        this.context.semanticEvents?.leaveScope(node);
        return node;
    }

    private isHeaderBoundary(): boolean {
        return this.isCompilerControlBoundary() || this.isKeyword([
            "END", "MODEND", "BEGIN", "FIN", "DCL", "DECLARE", "TYPE", "SPC", "SPECIFY"
        ]) || this.isOperator(";");
    }
}

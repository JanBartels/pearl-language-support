// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { FormalParameterNode } from '../../../ast/problem/declarations/formalParameterNode';
import { TailParser } from '../../tailParser';
import { FormalParameterParser } from './formalParameterParser';

export class FormalParameterListParser extends TailParser {
    parseList(): FormalParameterNode[] {
        const parameters: FormalParameterNode[] = [];
        this.skipProductionTrivia();
        if (!this.acceptLeftParenthesis()) return parameters;
        this.skipProductionTrivia();
        if (this.acceptRightParenthesis()) return parameters;

        while (!this.eof()) {
            const checkpoint = this.problemCheckpoint();
            const parameter = new FormalParameterParser(this.context).parse();
            if (parameter) {
                parameters.push(parameter);
            } else {
                if (!this.hasProblemsSince(checkpoint)) {
                    this.problems.error(this.location(), 'Expected a parameter.', { code: ParserDiagnosticCode.ExpectedFormalParameter });
                }
                this.synchronize([',', ')', ';', 'RETURNS', 'GLOBAL', 'END', 'MODEND']);
            }

            this.skipProductionTrivia();
            if (this.acceptComma()) {
                this.skipProductionTrivia();
                continue;
            }
            if (this.acceptRightParenthesis()) return parameters;
            this.problems.error(this.location(), "Expected ',' or ')' in the parameter list.", { code: ParserDiagnosticCode.ExpectedFormalParameterSeparator });
            this.synchronize([',', ')', ';', 'RETURNS', 'GLOBAL', 'END', 'MODEND']);
            if (this.acceptComma()) continue;
            this.acceptRightParenthesis();
            return parameters;
        }
        return parameters;
    }
}

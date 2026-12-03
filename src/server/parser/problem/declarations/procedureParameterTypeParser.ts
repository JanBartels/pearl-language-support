// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ProcedureParameterTypeNode } from '../../../ast/problem/declarations/procedureParameterTypeNode';
import type { SourceValue } from '../../../core/sourceValue';
import { ParserBase } from '../../parserBase';

/** Special formal parameter types not represented by ProblemDataTypeNode. */
export class ProcedureParameterTypeParser extends ParserBase {
    override parse(): ProcedureParameterTypeNode | undefined {
        this.skipProductionTrivia();
        const keyword = this.acceptKeyword([
            'SEMA', 'BOLT', 'IRPT', 'INTERRUPT', 'SIGNAL', 'DATION'
        ]);
        if (!keyword) return undefined;

        const qualifiers: SourceValue<string>[] = [];
        if (this.tokenText(keyword) === 'DATION') {
            this.skipProductionTrivia();
            // RTOS-UH also uses DATION ALPHIC without an explicit direction.
            const direction = this.acceptKeyword(['IN', 'OUT', 'INOUT']);
            if (direction) qualifiers.push(this.tokenValue(direction));
            this.skipProductionTrivia();
            const dationClass = this.expectKeyword(['ALPHIC', 'BASIC', 'ALL'],
                'Expected a DATION class after the transfer direction.');
            if (dationClass) qualifiers.push(this.tokenValue(dationClass));

            this.skipProductionTrivia();
            const control = this.acceptKeyword('CONTROL');
            if (control) {
                qualifiers.push(this.tokenValue(control));
                this.expectLeftParenthesis("Expected '(' after CONTROL.");
                this.skipProductionTrivia();
                const all = this.expectKeyword('ALL', "Expected ALL in the CONTROL attribute.");
                if (all) qualifiers.push(this.tokenValue(all));
                this.expectRightParenthesis("Expected ')' to close the CONTROL attribute.");
            }
        }
        return new ProcedureParameterTypeNode(this.tokenValue(keyword), qualifiers);
    }
}

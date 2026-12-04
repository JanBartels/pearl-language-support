// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { FormalParameterNode } from '../../../ast/problem/declarations/formalParameterNode';
import { ParserBase } from '../../parserBase';
import { OneIdentifierOrListParser } from '../identifiers/oneIdentifierOrListParser';
import { FormalParameterDimensionParser } from '../dimensions/formalParameterDimensionParser';
import { ProblemDataTypeParser } from '../types/problemDataTypeParser';
import { ProcedureParameterTypeParser } from './procedureParameterTypeParser';

/** FormalParameter ::= [IdentifierOrList [VirtualDimensions | DimensionAttribute]] [INV] ParameterType [IDENT]. */
export class FormalParameterParser extends ParserBase {
    override parse(): FormalParameterNode | undefined {
        this.skipProductionTrivia();
        const identifiers = new OneIdentifierOrListParser(this.context).parse();
        // RTOS-UH permits unnamed formal parameters, e.g. PROC(FLOAT IDENT).
        const dimension = identifiers
            ? new FormalParameterDimensionParser(this.context).parse()
            : undefined;
        this.skipProductionTrivia();
        const inv = this.acceptKeyword('INV');

        const type = new ProcedureParameterTypeParser(this.context).parse()
            ?? new ProblemDataTypeParser(this.context).parse();
        if (!type) {
            if (identifiers) {
                this.problems.error(this.location(), 'Expected a parameter type.', { code: ParserDiagnosticCode.ExpectedParameterType });
            }
            return undefined;
        }

        this.skipProductionTrivia();
        const ident = this.acceptKeyword(['IDENT', 'IDENTICAL']);
        return new FormalParameterNode(
            identifiers,
            dimension,
            inv ? this.tokenValue(inv) : undefined,
            type,
            ident ? this.tokenValue(ident) : undefined
        );
    }
}

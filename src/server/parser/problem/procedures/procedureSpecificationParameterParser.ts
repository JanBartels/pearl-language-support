// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { ProcedureSpecificationParameterNode }
    from '../../../ast/problem/procedures/procedureSpecificationParameterNode';
import { OneIdentifierOrListNode } from '../../../ast/problem/identifiers/oneIdentifierOrListNode';
import { OneIdentifierOrListParser } from '../identifiers/oneIdentifierOrListParser';
import { NamedTypeNode } from '../../../ast/problem/types/namedTypeNode';
import { ParserBase } from '../../parserBase';
import { ProcedureParameterTypeParser } from '../declarations/procedureParameterTypeParser';
import { VirtualDimensionListParser } from '../dimensions/virtualDimensionListParser';
import { ProblemDataTypeParser } from '../types/problemDataTypeParser';

/** FormalParameterFor-SPC ::= [documentary-identifier-or-list] [virtual-dimensions] [INV] Type [IDENT]. */
export class ProcedureSpecificationParameterParser extends ParserBase {
    override parse(): ProcedureSpecificationParameterNode | undefined {
        this.skipProductionTrivia();
        let identifiers: OneIdentifierOrListNode | undefined;
        let dimensions;
        let type;

        // The opening parenthesis is a common prefix of a documentary name
        // group and virtual dimensions. Consume it once, then distinguish
        // an identifier from commas/closing parenthesis, without lookahead
        // across a switched-comment boundary.
        if (this.acceptLeftParenthesis()) {
            this.skipProductionTrivia();
            if (this.isIdentifier()) {
                identifiers = new OneIdentifierOrListParser(this.context).parseAfterOpening();
                if (!identifiers) return undefined;
            } else {
                dimensions = new VirtualDimensionListParser(this.context).parseAfterOpening();
            }
        }
        // A user-defined type is also an identifier. Read it as a type unless
        // another type follows; only that situation makes it a documentary name.
        const first = identifiers || dimensions ? undefined : this.acceptIdentifier();
        if (first) {
            const value = this.tokenValue(first);
            this.skipProductionTrivia();
            if (this.isIdentifier() || this.isKeyword([
                'INV', 'FIXED', 'FLOAT', 'BIT', 'CHAR', 'CHARACTER', 'CLOCK', 'DUR', 'DURATION',
                'REF', 'STRUCT', 'DATION', 'SEMA', 'BOLT', 'IRPT', 'INTERRUPT', 'SIGNAL'
            ]) || this.isOperator('(')) {
                identifiers = new OneIdentifierOrListNode(false, [value]);
                dimensions = new VirtualDimensionListParser(this.context).parse();
            } else {
                type = new NamedTypeNode(value);
            }
        }

        // The documentary parameter name is optional. An unnamed array
        // parameter therefore starts directly with its virtual dimensions:
        // ENTRY( () FIXED ) or ENTRY( (,) FIXED ).
        // When a name was present, its dimensions have already been parsed.
        this.skipProductionTrivia();
        dimensions ??= new VirtualDimensionListParser(this.context).parse();
        this.skipProductionTrivia();
        const inv = this.acceptKeyword('INV');

        type ??= new ProcedureParameterTypeParser(this.context).parse()
            ?? new ProblemDataTypeParser(this.context).parse();
        if (!type) {
            this.problems.error(this.location(), 'Expected a parameter type in the procedure signature.', { code: ParserDiagnosticCode.ExpectedParameterType });
            return undefined;
        }
        this.skipProductionTrivia();
        const ident = this.acceptKeyword(['IDENT', 'IDENTICAL']);
        return new ProcedureSpecificationParameterNode(
            identifiers, dimensions, type, ident ? this.tokenValue(ident) : undefined,
            inv ? this.tokenValue(inv) : undefined
        );
    }
}

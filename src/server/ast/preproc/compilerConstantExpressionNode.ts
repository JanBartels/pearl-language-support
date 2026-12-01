// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstKind } from '../astKind';
import { AstNode } from '../astNode';
import { AstLookupResult } from '../astLookupResult';
import { SourceOffset } from '../../core/sourceOffset';
import { SourceValue } from '../../core/sourceValue';
import { ConstantFixedExpressionNode } from '../problem/expressions/constantFixedExpressionNode';

/** xcompconstexpression: arithmetic with at most one top-level comparison. */
export class CompilerConstantExpressionNode extends AstNode {
    constructor(
        readonly left: ConstantFixedExpressionNode,
        readonly operator: SourceValue<string> | undefined,
        readonly right: ConstantFixedExpressionNode | undefined
    ) {
        super(AstKind.CompilerConstantExpression);
        this.adopt(left);
        if (right) this.adopt(right);
    }

    override documentationProvider(): undefined { return undefined; }

    override lookupSourceValue(position: SourceOffset): AstLookupResult | undefined {
        return this.left.lookupSourceValue(position)
            ?? this.lookupOwnSourceValue(position, this.operator)
            ?? this.right?.lookupSourceValue(position);
    }

    override getChildren(): readonly AstNode[] {
        return this.right ? [this.left, this.right] : [this.left];
    }

    override dumpLabel(): string {
        return this.operator ? `CompilerConstantExpression(${this.operator.value})` : 'CompilerConstantExpression';
    }
}

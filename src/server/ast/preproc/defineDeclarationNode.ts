// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstKind } from '../astKind';
import { AstNode } from '../astNode';
import { AstLookupResult } from '../astLookupResult';
import { SourceOffset } from '../../core/sourceOffset';
import { SourceValue } from '../../core/sourceValue';
import { CompilerConstantExpressionNode } from './compilerConstantExpressionNode';
import { DefineDeclarationDocumentationProvider } from '../../documentation/preproc/defineDeclarationDocumentationProvider';

/** A syntactically complete compiler-internal constant declaration. */
export class DefineDeclarationNode extends AstNode {
    private static readonly provider = new DefineDeclarationDocumentationProvider();

    constructor(
        readonly keyword: SourceValue<string>,
        readonly name: SourceValue<string>,
        readonly equals: SourceValue<string> | undefined,
        readonly expression: CompilerConstantExpressionNode,
        readonly semicolon: SourceValue<string> | undefined
    ) {
        super(AstKind.DefineDeclaration);
        this.adopt(expression);
    }

    override documentationProvider(): DefineDeclarationDocumentationProvider {
        return DefineDeclarationNode.provider;
    }

    override lookupSourceValue(position: SourceOffset): AstLookupResult | undefined {
        return this.lookupOwnSourceValue(position, this.keyword)
            ?? this.lookupOwnSourceValue(position, this.name)
            ?? this.lookupOwnSourceValue(position, this.equals)
            ?? this.expression.lookupSourceValue(position)
            ?? this.lookupOwnSourceValue(position, this.semicolon);
    }

    override getChildren(): readonly AstNode[] { return [this.expression]; }

    override dumpLabel(): string { return `DefineDeclaration(${this.name.value})`; }
}

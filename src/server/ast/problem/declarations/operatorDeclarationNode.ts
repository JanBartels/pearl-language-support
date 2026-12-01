// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { SourceValue } from '../../../core/sourceValue';
import { SourceOffset } from '../../../core/sourceOffset';
import { Source } from '../../../source/source';
import { AstKind } from '../../astKind';
import { AstNode } from '../../astNode';
import { AstLookupResult } from '../../astLookupResult';
import { OperatorDeclarationDocumentationProvider } from '../../../documentation/problem/declarations/operatorDeclarationDocumentationProvider';
import { FoldingRegionCollection } from '../../../folding/foldingRegionCollection';
import { createInclusiveFoldingRegion } from '../../../folding/foldingRegion';
import { FormalParameterNode } from './formalParameterNode';
import { ProblemDataTypeNode } from '../types/problemDataTypeNode';

/** An overload declaration, not a named PROC symbol. */
export class OperatorDeclarationNode extends AstNode {
    private static readonly provider = new OperatorDeclarationDocumentationProvider();

    constructor(
        public readonly keyword: SourceValue<string>,
        public readonly operator: SourceValue<string> | undefined,
        public readonly parameters: readonly FormalParameterNode[],
        public readonly returnsKeyword: SourceValue<string> | undefined,
        public readonly resultType: ProblemDataTypeNode | undefined,
        public readonly body: readonly AstNode[],
        public readonly endKeyword: SourceValue<string> | undefined
    ) {
        super(AstKind.OperatorDeclaration);
        this.adoptAll(parameters);
        if (resultType) this.adopt(resultType);
        this.adoptAll(body);
    }

    override documentationProvider() { return OperatorDeclarationNode.provider; }

    override getChildren(): readonly AstNode[] {
        return [...this.parameters, ...(this.resultType ? [this.resultType] : []), ...this.body];
    }

    override lookupSourceValue(position: SourceOffset): AstLookupResult | undefined {
        for (const child of this.getChildren()) {
            const found = child.lookupSourceValue(position);
            if (found) return found;
        }
        return this.lookupOwnSourceValue(position, this.keyword)
            ?? this.lookupOwnSourceValue(position, this.operator)
            ?? this.lookupOwnSourceValue(position, this.returnsKeyword)
            ?? this.lookupOwnSourceValue(position, this.endKeyword);
    }

    override addFoldingRegionsTo(source: Source, regions: FoldingRegionCollection): void {
        const start = this.keyword.location;
        const end = this.endKeyword?.location;
        if (!start || !end || start.source !== source || end.source !== source) return;
        const region = createInclusiveFoldingRegion(start, end);
        if (region) regions.add(region);
    }

    override dumpLabel(): string {
        return `OperatorDeclaration(${this.operator?.value ?? '?'}, ${this.parameters.length} parameter groups)`;
    }
}

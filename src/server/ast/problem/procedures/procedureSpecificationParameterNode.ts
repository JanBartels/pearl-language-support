// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { SourceValue } from '../../../core/sourceValue';
import { SourceOffset } from '../../../core/sourceOffset';
import { AstKind } from '../../astKind';
import { AstLookupResult } from '../../astLookupResult';
import { AstNode } from '../../astNode';
import { ProcedureSpecificationParameterDocumentationProvider } from '../../../documentation/problem/procedures/procedureSpecificationParameterDocumentationProvider';
import { VirtualDimensionListNode } from '../dimensions/virtualDimensionListNode';
import { OneIdentifierOrListNode } from '../identifiers/oneIdentifierOrListNode';
import { FormalParameterTypeNode } from '../declarations/formalParameterNode';

/** Optional documentary names in an SPC/REF PROC signature, never declarations.
 * One syntactic group owns one type subtree, even if it denotes several parameters.
 */
export class ProcedureSpecificationParameterNode extends AstNode {
    private static readonly provider = new ProcedureSpecificationParameterDocumentationProvider();

    constructor(
        public readonly identifiers: OneIdentifierOrListNode | undefined,
        public readonly dimensions: VirtualDimensionListNode | undefined,
        public readonly type: FormalParameterTypeNode,
        public readonly ident: SourceValue<string> | undefined,
        public readonly invKeyword: SourceValue<string> | undefined
    ) {
        super(AstKind.ProcedureSpecificationParameter);
        if (identifiers) this.adopt(identifiers);
        if (dimensions) this.adopt(dimensions);
        this.adopt(type);
    }

    /** Compatibility accessor for consumers of an individual documentary name. */
    get name(): SourceValue<string> | undefined { return this.identifiers?.identifiers[0]; }
    get parameterCount(): number { return this.identifiers?.identifiers.length ?? 1; }

    override documentationProvider(): ProcedureSpecificationParameterDocumentationProvider {
        return ProcedureSpecificationParameterNode.provider;
    }
    override lookupSourceValue(position: SourceOffset): AstLookupResult | undefined {
        return this.identifiers?.lookupSourceValue(position)
            ?? this.dimensions?.lookupSourceValue(position)
            ?? this.type.lookupSourceValue(position)
            ?? this.lookupOwnSourceValue(position, this.invKeyword)
            ?? this.lookupOwnSourceValue(position, this.ident);
    }
    override getChildren(): readonly AstNode[] {
        return [...(this.identifiers ? [this.identifiers] : []), ...(this.dimensions ? [this.dimensions] : []), this.type];
    }
    override dumpLabel(): string {
        return `ProcedureSpecificationParameter(${this.identifiers?.identifiers.map(name => name.value).join(', ') ?? '-'}${this.ident ? ', IDENT' : ''}${this.invKeyword ? ', INV' : ''})`;
    }
}

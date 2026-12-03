// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { OneIdentifierOrListNode } from '../../../ast/problem/identifiers/oneIdentifierOrListNode';
import { AstLookupResult } from '../../../ast/astLookupResult';
import { lookupBoundSymbol } from '../../../semantic/bindingIndex';
import type { SemanticContext } from '../../../semantic/semanticContext';
import { DocumentationProvider } from '../../documentationProvider';
import { appendSemanticSymbolDocumentation } from '../../semanticSymbolDocumentation';
import type { CallSignatureIndex } from '../../../semantic/callSignatureIndex';
import { formatCallSignatures } from '../../callSignatureFormatting';
import { inlineCode } from '../../markdownUtils';
import { appendParameterAttributes } from '../../parameterDocumentation';
import { AstKind } from '../../../ast/astKind';
import type { ProcedureSpecificationParameterNode } from '../../../ast/problem/procedures/procedureSpecificationParameterNode';

export class OneIdentifierOrListDocumentationProvider extends DocumentationProvider<OneIdentifierOrListNode> {
    override getDocumentation(
        node: OneIdentifierOrListNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext,
        callSignatures?: CallSignatureIndex
    ): string | undefined {
        for (const identifier of node.identifiers) {
            if (lookup.element !== identifier) {
                continue;
            }

            const documentation = `# ${inlineCode(identifier.value)}`;
            if (node.parent?.kind === AstKind.ProcedureSpecificationParameter) {
                const parameter = node.parent as ProcedureSpecificationParameterNode;
                return appendParameterAttributes(`${documentation}\n\nParameter name in a procedure signature.`,
                    !!parameter.ident, !!parameter.invKeyword);
            }

            if (!semanticContext) {
                return documentation;
            }

            const symbol = lookupBoundSymbol(semanticContext.bindings, identifier);
            if (!symbol) {
                return documentation;
            }

            return appendSemanticSymbolDocumentation(documentation, symbol, semanticContext,
                formatCallSignatures(callSignatures?.getForElement(identifier)));
        }

        return undefined;
    }
}

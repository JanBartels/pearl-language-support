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

            const documentation = `
# Identifier

Identifier \`${identifier.value}\`.

${node.parenthesized
    ? 'This identifier is part of a parenthesized identifier list.'
    : 'This identifier is specified without parentheses.'}
`;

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

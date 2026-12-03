// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { FormalParameterNode } from '../../../ast/problem/declarations/formalParameterNode';
import { SemanticContext } from '../../../semantic/semanticContext';
import { lookupBoundSymbol } from '../../../semantic/bindingIndex';
import { DocumentationProvider } from '../../documentationProvider';
import { appendSemanticSymbolDocumentation } from '../../semanticSymbolDocumentation';
import { inlineCode } from '../../markdownUtils';
import { appendParameterAttributes, identificationDocumentation, parameterProtectionDocumentation } from '../../parameterDocumentation';

export class FormalParameterDocumentationProvider extends DocumentationProvider<FormalParameterNode> {
    override getDocumentation(
        node: FormalParameterNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext
    ): string | undefined {
        const name = node.identifiers?.identifiers.find(value => value === lookup.element);
        if (name) {
            const symbol = semanticContext
                ? lookupBoundSymbol(semanticContext.bindings, name)
                : undefined;
            return symbol && semanticContext
                ? appendSemanticSymbolDocumentation(`# ${inlineCode(name.value)}`, symbol, semanticContext)
                : appendParameterAttributes(`# ${inlineCode(name.value)}\n\n**Symbol:** parameter`,
                    !!node.identKeyword, !!node.invKeyword);
        }
        if (lookup.element === node.identKeyword) {
            return identificationDocumentation;
        }
        if (lookup.element === node.invKeyword) {
            return parameterProtectionDocumentation;
        }
        return undefined;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { inlineCode } from '../markdownUtils';
import { DocumentationProvider } from '../documentationProvider';
import type { DefineDeclarationNode } from '../../ast/preproc/defineDeclarationNode';
import type { AstLookupResult } from '../../ast/astLookupResult';
import type { SemanticContext } from '../../semantic/semanticContext';
import { lookupBoundSymbol } from '../../semantic/bindingIndex';
import { appendSemanticSymbolDocumentation } from '../semanticSymbolDocumentation';

export class DefineDeclarationDocumentationProvider extends DocumentationProvider<DefineDeclarationNode> {
    override getDocumentation(node: DefineDeclarationNode, lookup: AstLookupResult,
        semanticContext?: SemanticContext): string | undefined {
        if (lookup.element === node.keyword) {
            return '# #DEFINE\n\nDefines a named compiler constant.\n\n```pearl\n#DEFINE Limit = 100;\n```';
        }
        if (lookup.element === node.name) {
            const documentation = `# ${inlineCode(node.name.value)}`;
            const symbol = semanticContext && lookupBoundSymbol(semanticContext.bindings, node.name);
            return symbol && semanticContext
                ? appendSemanticSymbolDocumentation(documentation, symbol, semanticContext)
                : `${documentation}\n\nNamed compiler constant.`;
        }
        return undefined;
    }
}

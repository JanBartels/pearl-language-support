// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { GotoStatementNode } from '../../../ast/problem/statements/gotoStatementNode';
import { SemanticContext } from '../../../semantic/semanticContext';
import { lookupBoundSymbol } from '../../../semantic/bindingIndex';
import { inlineCode } from '../../markdownUtils';
import { DocumentationProvider } from '../../documentationProvider';
import { appendSemanticSymbolDocumentation } from '../../semanticSymbolDocumentation';

export class GotoStatementDocumentationProvider extends DocumentationProvider<GotoStatementNode> {
    override getDocumentation(
        node: GotoStatementNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext
    ): string | undefined {
        if (lookup.element === node.keyword) {
            return '# GOTO\n\n`GOTO Label;` jumps to a labeled statement in the same task or procedure. '
                + 'Forward jumps are allowed; jumps into an inner block or loop are not.';
        }
        if (lookup.element === node.target && node.target) {
            const text = `# ${inlineCode(node.target.value)}\n\nJump target.`;
            const symbol = semanticContext && lookupBoundSymbol(semanticContext.bindings, node.target);
            return symbol && semanticContext
                ? appendSemanticSymbolDocumentation(text, symbol, semanticContext)
                : text;
        }
        return undefined;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { CallStatementNode } from '../../../ast/problem/statements/callStatementNode';
import { SemanticContext } from '../../../semantic/semanticContext';
import { lookupBoundSymbol } from '../../../semantic/bindingIndex';
import { builtinDocumentation } from '../../builtinDocumentation';
import { DocumentationProvider } from '../../documentationProvider';
import { md, inlineCode } from '../../markdownUtils';
import { appendSemanticSymbolDocumentation } from '../../semanticSymbolDocumentation';
import type { CallSignatureIndex } from '../../../semantic/callSignatureIndex';
import { formatCallSignatures } from '../../callSignatureFormatting';

export class CallStatementDocumentationProvider extends DocumentationProvider<CallStatementNode> {
    override getDocumentation(
        node: CallStatementNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext,
        callSignatures?: CallSignatureIndex
    ): string | undefined {
        if (lookup.element === node.keyword) {
            return '# CALL\n\nCalls a procedure directly or through a REF PROC reference.';
        }
        if (lookup.element === node.target) {
            const symbol = semanticContext && node.target
                ? lookupBoundSymbol(semanticContext.bindings, node.target) : undefined;
            if (symbol && semanticContext) {
                return appendSemanticSymbolDocumentation(`# ${inlineCode(node.target?.value ?? 'CALL')}`, symbol, semanticContext,
                    node.target ? formatCallSignatures(callSignatures?.getForElement(node.target)) : undefined);
            }
            const builtin = semanticContext && node.target
                ? semanticContext.builtinBindings.get(node.target) : undefined;
            return builtin ? builtinDocumentation(builtin)
                : md`# Procedure call ${node.target?.value ?? ''}`;
        }
        return undefined;
    }
}

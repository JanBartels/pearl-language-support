// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { ProcedureDeclarationNode } from '../../../ast/problem/declarations/procedureDeclarationNode';
import { SemanticContext } from '../../../semantic/semanticContext';
import { lookupBoundSymbol } from '../../../semantic/bindingIndex';
import { DocumentationProvider } from '../../documentationProvider';
import { appendSemanticSymbolDocumentation } from '../../semanticSymbolDocumentation';
import type { CallSignatureIndex } from '../../../semantic/callSignatureIndex';
import { formatCallSignatures } from '../../callSignatureFormatting';
import { md, inlineCode, appendCodeField } from '../../markdownUtils';
import { shellProcedureReturnStatusDocumentation } from '../../module/shellProcedureReturnStatusDocumentation';

export class ProcedureDeclarationDocumentationProvider
    extends DocumentationProvider<ProcedureDeclarationNode> {
    override getDocumentation(
        node: ProcedureDeclarationNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext,
        callSignatures?: CallSignatureIndex
    ): string | undefined {
        // The semantic shell mapping comes from SHELLMODULE validation.
        // Do not inspect unrelated AST nodes or repeat name resolution here.
        const shellCommand = semanticContext?.shellCommandsByProcedure.get(node);
        const shellName = shellCommand?.commandName.value.replace(/^['"]|['"]$/g, '');
        const shellDocumentation = shellName
            ? appendCodeField('', 'Shell command', shellName)
                + `\n\n${shellProcedureReturnStatusDocumentation}`
            : '';

        if (lookup.element === node.name) {
            const text = `# ${inlineCode(node.name.value)}`;
            const symbol = semanticContext
                ? lookupBoundSymbol(semanticContext.bindings, node.name)
                : undefined;
            const documentation = symbol && semanticContext
                ? appendSemanticSymbolDocumentation(text, symbol, semanticContext,
                    formatCallSignatures(callSignatures?.getForElement(node.name)))
                : `${text}\n\n${node.returnsKeyword ? 'Function' : 'Procedure'}.`;
            return documentation + shellDocumentation;
        }
        if (lookup.element === node.xhelpText) {
            return md`# XHELP

Shell command help text: ${node.xhelpText?.value ?? ''}`;
        }
        if (lookup.element === node.procKeyword) {
            return md`# PROC

Declares a procedure. With RETURNS, the procedure can be used as a function.` + shellDocumentation;
        }
        if (lookup.element === node.returnsKeyword) {
            return md`# RETURNS

Declares the type of the procedure result.`
                + (shellCommand ? `\n\n${shellProcedureReturnStatusDocumentation}` : '');
        }
        if (lookup.element === node.endKeyword) {
            return md`# END

Ends the procedure \`${node.name.value}\`.`;
        }
        return undefined;
    }
}

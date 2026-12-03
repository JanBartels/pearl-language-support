// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { ReturnStatementNode } from '../../../ast/problem/statements/returnStatementNode';
import { ProcedureDeclarationNode } from '../../../ast/problem/declarations/procedureDeclarationNode';
import { OperatorDeclarationNode } from '../../../ast/problem/declarations/operatorDeclarationNode';
import { enclosingCallableBody } from '../../../semantic/callableBody';
import { DocumentationProvider } from '../../documentationProvider';
import { appendCodeField, md } from '../../markdownUtils';
import { formatSemanticType } from '../../semanticTypeDocumentation';
import type { SemanticContext } from '../../../semantic/semanticContext';
import { lookupBoundSymbol } from '../../../semantic/bindingIndex';
import { SymbolKind } from '../../../semantic/symbolKind';

export class ReturnStatementDocumentationProvider extends DocumentationProvider<ReturnStatementNode> {
    override getDocumentation(
        node: ReturnStatementNode, lookup: AstLookupResult, semanticContext?: SemanticContext
    ): string | undefined {
        if (lookup.element !== node.keyword) return undefined;
        const callable = enclosingCallableBody(node);
        const owner = callable instanceof ProcedureDeclarationNode
            ? md`Returns from \`${callable.name.value}\`.`
            : callable instanceof OperatorDeclarationNode && callable.operator
                ? md`Returns from operator \`${callable.operator.value}\`.`
                : '';
        const symbol = callable instanceof ProcedureDeclarationNode && semanticContext
            ? lookupBoundSymbol(semanticContext.bindings, callable.name) : undefined;
        const resultType = callable instanceof OperatorDeclarationNode && callable.operator
            ? semanticContext?.operators.declarations.get(callable.operator)?.resultType
            : symbol?.kind === SymbolKind.Procedure ? symbol.resultType : undefined;
        const documentation = md`# RETURN

${node.expression ? 'Returns a value.' : 'Returns control to the caller.'}`
            + (owner ? `\n\n${owner}` : '');
        return resultType
            ? appendCodeField(documentation, 'Expected result type', formatSemanticType(resultType))
            : documentation;
    }
}

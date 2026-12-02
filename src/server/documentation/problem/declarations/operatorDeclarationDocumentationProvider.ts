// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { OperatorDeclarationNode } from '../../../ast/problem/declarations/operatorDeclarationNode';
import { DocumentationProvider } from '../../documentationProvider';
import type { SemanticContext } from '../../../semantic/semanticContext';
import { operatorSignatureDocumentation } from '../../operatorSignatureDocumentation';

export class OperatorDeclarationDocumentationProvider extends DocumentationProvider<OperatorDeclarationNode> {
    override getDocumentation(node: OperatorDeclarationNode, lookup: AstLookupResult, semanticContext?: SemanticContext): string | undefined {
        if (lookup.element === node.keyword || lookup.element === node.operator) {
            const signature = node.operator && semanticContext?.operators.lookup(node.operator);
            return signature ? operatorSignatureDocumentation(signature)
                : '# OPERATOR\n\nDeclares a user-defined operator.';
        }
        if (lookup.element === node.returnsKeyword) return '# RETURNS\n\nDeclares the operator result type.';
        if (lookup.element === node.endKeyword) return '# END\n\nEnds the operator body.';
        return undefined;
    }
}

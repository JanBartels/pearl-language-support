// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { OperatorDeclarationNode } from '../../../ast/problem/declarations/operatorDeclarationNode';
import { DocumentationProvider } from '../../documentationProvider';

export class OperatorDeclarationDocumentationProvider extends DocumentationProvider<OperatorDeclarationNode> {
    override getDocumentation(node: OperatorDeclarationNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.keyword || lookup.element === node.operator)
            return `# OPERATOR ${node.operator?.value ?? ''}\n\nDeclares a user-defined operator. Its parameters and body are analyzed; overload resolution is not yet supported.`;
        if (lookup.element === node.returnsKeyword) return '# RETURNS\n\nDeclares the operator result type.';
        if (lookup.element === node.endKeyword) return '# END\n\nEnds the operator body.';
        return undefined;
    }
}

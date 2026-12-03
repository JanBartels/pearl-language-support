// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DocumentationProvider } from '../../documentationProvider';
import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { TryExpressionNode } from '../../../ast/problem/expressions/tryExpressionNode';
import type { SemanticContext } from '../../../semantic/semanticContext';

export class TryExpressionDocumentationProvider extends DocumentationProvider<TryExpressionNode> {
    override getDocumentation(node: TryExpressionNode, lookup: AstLookupResult, _semanticContext?: SemanticContext): string | undefined {
        if (lookup.element !== node.keyword) return undefined;
        return '# TRY\n\nAttempts to acquire a SEMA without blocking the task.\n\nSyntax: `TRY Name`\n\nResult type: `BIT(1)`.';
    }
}

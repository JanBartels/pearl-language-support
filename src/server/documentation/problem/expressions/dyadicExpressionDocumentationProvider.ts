// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { DyadicExpressionNode } from '../../../ast/problem/expressions/dyadicExpressionNode';
import type { SemanticContext } from '../../../semantic/semanticContext';
import { DocumentationProvider } from '../../documentationProvider';
import { intrinsicOperatorDocumentation } from './intrinsicOperatorDocumentation';
import { operatorSignatureDocumentation } from '../../operatorSignatureDocumentation';
import { appendExpressionTypeDocumentation } from './expressionTypeDocumentation';

export class DyadicExpressionDocumentationProvider extends DocumentationProvider<DyadicExpressionNode> {
    override getDocumentation(
        node: DyadicExpressionNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext
    ): string | undefined {
        if (lookup.element !== node.operator) return undefined;
        const overload = semanticContext?.operators.lookup(node.operator);
        return appendExpressionTypeDocumentation(
            overload ? operatorSignatureDocumentation(overload) : intrinsicOperatorDocumentation(node.operator.value, 'dyadic'),
            node,
            semanticContext,
            overload?.resultType
        );
    }
}

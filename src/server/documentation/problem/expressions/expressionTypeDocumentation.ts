// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { ExpressionNode } from '../../../ast/problem/expressions/expressionNode';
import type { SemanticType } from '../../../semantic/semanticType';
import type { SemanticContext } from '../../../semantic/semanticContext';
import { appendCodeField } from '../../markdownUtils';
import { formatSemanticType } from '../../semanticTypeDocumentation';

/** Display an already inferred type. Hover never performs semantic analysis. */
export function appendExpressionTypeDocumentation(
    documentation: string,
    expression: ExpressionNode,
    semanticContext?: SemanticContext,
    alreadyDisplayedType?: SemanticType
): string {
    const type = semanticContext?.expressionTypes.get(expression);
    if (!type) return documentation;
    const formatted = formatSemanticType(type);
    // Compare the actual display values, not underlying/alias-normalized types.
    if (alreadyDisplayedType && formatted === formatSemanticType(alreadyDisplayedType)) return documentation;
    return appendCodeField(documentation, 'Expression type', formatted);
}

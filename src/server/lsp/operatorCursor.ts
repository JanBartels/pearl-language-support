// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { mapToOriginalLocation, type SourceOffset } from '../core/sourceOffset';
import { SourceHighlightKind } from '../semantic/sourceHighlight';
import type { Analysis } from '../validation/analysis';

/** An actual operator token is not an identifier-end caret position. Use the
 * compiler's existing classifications, including intrinsic operators. */
export function isOperatorAtPosition(analysis: Analysis, position: SourceOffset): boolean {
    return analysis.sourceHighlights?.some(h => h.kind === SourceHighlightKind.Operator
        && h.element.contains(position)) ?? false;
}

/** The mouse can select the right edge of a one-character operator. Retry
 * only at a physical, uniquely bound operator immediately before whitespace
 * (or EOF). Never reinterpret an adjacent token or a macro invocation. */
export function operatorEndFallback(analysis: Analysis, position: SourceOffset): SourceOffset | undefined {
    const operators = analysis.semanticContext?.operators;
    if (!operators || position.offset === 0 || isOperatorAtPosition(analysis, position)) return undefined;
    const previous = {...position, offset: position.offset - 1};
    const lookup = analysis.ast.lookupSourceValue(previous);
    if (!lookup?.element.location) return undefined;
    const signature = operators.lookup(lookup.element);
    if (!signature || operators.lookupAt(previous) !== signature) return undefined;
    const physical = mapToOriginalLocation(lookup.element.location);
    const text = physical.source.text;
    if (physical.span.end !== position.offset ||
        text.slice(physical.span.start, physical.span.end) !== lookup.element.value) return undefined;
    if (position.offset < text.length && !/\s/.test(text.charAt(position.offset))) return undefined;
    return previous;
}

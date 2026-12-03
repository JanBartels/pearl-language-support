// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { LabeledStatementNode } from '../../../ast/problem/statements/labeledStatementNode';
import { SemanticContext } from '../../../semantic/semanticContext';
import { lookupBoundSymbol } from '../../../semantic/bindingIndex';
import { inlineCode } from '../../markdownUtils';
import { DocumentationProvider } from '../../documentationProvider';
import { appendSemanticSymbolDocumentation } from '../../semanticSymbolDocumentation';

export class LabeledStatementDocumentationProvider extends DocumentationProvider<LabeledStatementNode> {
    override getDocumentation(
        node: LabeledStatementNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext
    ): string | undefined {
        const label = node.labels.find(value => value === lookup.element);
        if (!label) return undefined;

        const text = `# ${inlineCode(label.value)}\n\nLabels the following statement. `
            + 'Multiple labels may identify the same statement. '
            + 'GOTO statements in the same task or procedure may jump to this label, '
            + 'provided the jump does not enter an inner block.';
        const symbol = semanticContext && lookupBoundSymbol(semanticContext.bindings, label);
        return symbol && semanticContext
            ? appendSemanticSymbolDocumentation(text, symbol, semanticContext)
            : text;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import { NameExpressionNode } from '../../../ast/problem/expressions/nameExpressionNode';
import type { NameSegmentNode } from '../../../ast/problem/expressions/nameSegmentNode';
import { lookupBoundSymbol } from '../../../semantic/bindingIndex';
import { SymbolKind } from '../../../semantic/symbolKind';
import type { SemanticType } from '../../../semantic/semanticType';
import type { SemanticContext } from '../../../semantic/semanticContext';
import type { CallSignatureIndex } from '../../../semantic/callSignatureIndex';
import { DocumentationProvider } from '../../documentationProvider';
import { md, inlineCode } from '../../markdownUtils';
import { appendSemanticSymbolDocumentation } from '../../semanticSymbolDocumentation';
import { formatCallSignatures } from '../../callSignatureFormatting';
import { builtinDocumentation } from '../../builtinDocumentation';
import { intrinsicOperatorDocumentation } from './intrinsicOperatorDocumentation';
import { appendExpressionTypeDocumentation } from './expressionTypeDocumentation';

export class NameSegmentDocumentationProvider extends DocumentationProvider<NameSegmentNode> {
    override getDocumentation(
        node: NameSegmentNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext,
        callSignatures?: CallSignatureIndex
    ): string | undefined {
        if (lookup.element === node.dot) {
            return '# Structure selection\n\nThe dot selects a component of a structured name.';
        }
        if (lookup.element !== node.identifier) return undefined;

        const symbol = semanticContext && lookupBoundSymbol(semanticContext.bindings, node.identifier);
        const monadicOperator = semanticContext?.monadicOperatorBindings.has(node.identifier) === true;
        const selector = !symbol && node.dot && node.suffix
            && (node.identifier.value === 'BIT' || node.identifier.value === 'CHAR'
                || node.identifier.value === 'CHARACTER');
        let documentation = symbol ? `# ${inlineCode(node.identifier.value)}`
            : monadicOperator
            ? intrinsicOperatorDocumentation(node.identifier.value, 'monadic')
            : selector
            ? md`# String selector

\`.${node.identifier.value}(i)\` selects a single ${node.identifier.value === 'BIT' ? 'bit' : 'character'} of the named object. Its index must be FIXED.`
            : md`# Identifier

Name \`${node.identifier.value}\` in an expression.`;
        let alreadyDisplayedType: SemanticType | undefined;
        if (symbol && semanticContext) {
            // Shared display signature for CALL and function expressions.
            // Array indices have no signature in the compiler-side index.
            documentation = appendSemanticSymbolDocumentation(
                documentation, symbol, semanticContext,
                formatCallSignatures(callSignatures?.getForElement(node.identifier))
            );
            switch (symbol.kind) {
                case SymbolKind.DataObject:
                case SymbolKind.Parameter:
                case SymbolKind.Identification:
                case SymbolKind.StructComponent:
                case SymbolKind.LoopControlVariable:
                    alreadyDisplayedType = symbol.type;
                    break;
                case SymbolKind.Procedure:
                    alreadyDisplayedType = symbol.signature?.resultType ?? symbol.resultType;
                    break;
            }
        } else {
            const builtin = semanticContext?.builtinBindings.get(node.identifier);
            if (builtin) {
                documentation = builtinDocumentation(builtin);
                const result = builtin.signatures.length === 1 ? builtin.signatures[0]?.result : undefined;
                if (result?.kind === 'type' && result.type.kind === 'exact') {
                    alreadyDisplayedType = result.type.type;
                }
            }
        }
        // A segment is a syntactic component; only the enclosing expression
        // has a result type. Do not invent a type for unimplemented selections.
        if (node.parent instanceof NameExpressionNode
            && node.parent.segments[node.parent.segments.length - 1] === node) {
            documentation = appendExpressionTypeDocumentation(documentation, node.parent, semanticContext, alreadyDisplayedType);
        }
        return documentation;
    }
}

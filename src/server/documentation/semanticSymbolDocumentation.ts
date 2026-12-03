// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SemanticContext } from '../semantic/semanticContext';
import type { SemanticSymbol } from '../semantic/symbol';
import { SymbolKind } from '../semantic/symbolKind';
import { ScopeKind } from '../semantic/scope';
import { formatSemanticType } from './semanticTypeDocumentation';
import { appendCodeField } from './markdownUtils';
import { appendParameterAttributes } from './parameterDocumentation';
import {
    appendSemanticConstantValue,
    appendSemanticInitialValue,
    appendSemanticPresetValues
} from './semanticConstantValueDocumentation';

export function appendSemanticSymbolDocumentation(
    documentation: string,
    symbol: SemanticSymbol,
    semanticContext: SemanticContext,
    displaySignature?: string
): string {
    const base = documentation.trimEnd();
    switch (symbol.kind) {
        case SymbolKind.DataObject:
            return appendDataObjectDocumentation(base, symbol, semanticContext, displaySignature);

        case SymbolKind.Type: {
            const type = semanticContext.typeDefinitions.get(symbol);
            let result = appendSymbolKind(base, 'type');
            if (type) result = appendCodeField(result, 'Type', formatSemanticType(type));
            return displaySignature ? appendCodeField(result, 'Signature', displaySignature) : result;
        }

        case SymbolKind.StructComponent: {
            const result = appendCodeField(appendSymbolKind(base, 'structure component'),
                'Type', formatSemanticType(symbol.type));
            return symbol.containingType
                ? appendCodeField(result, 'Containing structure type', formatSemanticType(symbol.containingType))
                : result;
        }

        case SymbolKind.Module:
            return appendSymbolKind(base, 'module');

        case SymbolKind.Parameter:
        case SymbolKind.Identification: {
            let result = appendSymbolKind(base, 'parameter');
            if (symbol.type) result = appendCodeField(result, 'Type', formatSemanticType(symbol.type));
            return appendParameterAttributes(result, symbol.byIdentification === true, symbol.assignmentProtected === true);
        }

        case SymbolKind.Procedure: {
            let result = appendSymbolKind(base, `${symbol.global ? 'global ' : ''}${
                symbol.signature?.hasResult || symbol.resultType ? 'function' : 'procedure'}`);
            const signature = displaySignature ?? (symbol.signature && formatSemanticType(symbol.signature));
            if (signature) return appendCodeField(result, 'Signature', signature);
            // A signature normally includes RETURNS; retain the result if only
            // that fact is available in an incomplete declaration.
            if (symbol.resultType) result = appendCodeField(result, 'Result type', formatSemanticType(symbol.resultType));
            return result;
        }

        case SymbolKind.Task:
            return appendSymbolKind(base, `${symbol.global ? 'global ' : ''}task`);

        case SymbolKind.LoopControlVariable:
            return appendCodeField(appendSymbolKind(base, 'loop control variable'), 'Type', formatSemanticType(symbol.type));

        case SymbolKind.Format:
            return appendSymbolKind(base, 'FORMAT declaration');

        case SymbolKind.Label:
            return appendSymbolKind(base, 'label');
    }
}

function appendSymbolKind(documentation: string, kind: string): string {
    return `${documentation}\n\n**Symbol:** ${kind}`;
}

function appendDataObjectDocumentation(
    documentation: string,
    symbol: Extract<SemanticSymbol, { kind: SymbolKind.DataObject }>,
    semanticContext: SemanticContext,
    displaySignature?: string
): string {
    const constantValue = semanticContext.namedConstantValues.get(symbol);
    const kind = constantValue ? 'constant' : 'variable';
    const scopeLabel = symbol.declarationScope === ScopeKind.TranslationUnit ? 'compiler constant'
        : symbol.global ? `global ${kind}`
        : symbol.declarationScope === ScopeKind.Module ? `module ${kind}`
        : symbol.declarationScope !== undefined ? `local ${kind}`
        : constantValue ? 'constant' : 'data object';

    let result = appendCodeField(appendSymbolKind(documentation, scopeLabel), 'Type', formatSemanticType(symbol.type));
    if (displaySignature) result = appendCodeField(result, 'Signature', displaySignature);
    if (symbol.assignmentProtected) result = appendCodeField(result, 'Assignment protection', 'INV');

    // Values describe the bound declaration, not the current runtime value
    // or the value of an individual selected array element.
    result = constantValue
        ? appendSemanticConstantValue(result, constantValue)
        : appendSemanticInitialValue(result, semanticContext.initialValues.get(symbol));

    return appendSemanticPresetValues(result, semanticContext.semaPresetValues.get(symbol));
}

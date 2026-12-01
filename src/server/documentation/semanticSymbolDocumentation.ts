// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SemanticContext } from '../semantic/semanticContext';
import type { SemanticSymbol } from '../semantic/symbol';
import { SymbolKind } from '../semantic/symbolKind';
import { ScopeKind } from '../semantic/scope';
import { formatSemanticType } from './semanticTypeDocumentation';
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
    switch (symbol.kind) {
        case SymbolKind.DataObject:
            return appendDataObjectDocumentation(documentation, symbol, semanticContext, displaySignature);

        case SymbolKind.Type: {
            const type = semanticContext.typeDefinitions.get(symbol);
            return type ? `${documentation}\n\n**Type:** \`${formatSemanticType(type)}\``
                + (displaySignature ? `\n\n**Signature:** \`${displaySignature}\`` : '')
                : documentation;
        }

        case SymbolKind.StructComponent:
            return `${documentation}\n\n**Symbol:** structure component`
                + `\n\n**Type:** \`${formatSemanticType(symbol.type)}\``
                + (symbol.containingType
                    ? `\n\n**Containing structure type:** \`${formatSemanticType(symbol.containingType)}\``
                    : '');

        case SymbolKind.Module:
            return `${documentation}\n\n**Symbol:** module`;

        case SymbolKind.Parameter:
        case SymbolKind.Identification:
            return `${documentation}\n\n**Symbol:** ${symbol.byIdentification ? 'identification' : 'parameter'}`
                + (symbol.type ? `\n\n**Type:** \`${formatSemanticType(symbol.type)}\`` : '')
                + (symbol.assignmentProtected ? '\n\n**Assignment protection:** INV' : '');

        case SymbolKind.Procedure:
            return `${documentation}\n\n**Symbol:** procedure`
                + (symbol.signature
                    ? `\n\n**Signature:** \`${displaySignature ?? formatSemanticType(symbol.signature)}\`` : '')
                + (symbol.resultType
                    ? `\n\n**Result type:** \`${formatSemanticType(symbol.resultType)}\``
                    : '');

        case SymbolKind.Task:
            return `${documentation}\n\n**Symbol:** task`;

        case SymbolKind.LoopControlVariable:
            return `${documentation}\n\n**Symbol:** loop control variable`
                + `\n\n**Type:** \`${formatSemanticType(symbol.type)}\``;

        case SymbolKind.Format:
            return `${documentation}\n\n**Symbol:** FORMAT declaration`;

        case SymbolKind.Label:
            return `${documentation}\n\n**Symbol:** label`;
    }
}

function appendDataObjectDocumentation(
    documentation: string,
    symbol: Extract<SemanticSymbol, { kind: SymbolKind.DataObject }>,
    semanticContext: SemanticContext,
    displaySignature?: string
): string {
    const scopeLabel = symbol.declarationScope === undefined ? undefined
        : symbol.global ? 'global variable'
        : symbol.declarationScope === ScopeKind.TranslationUnit ? 'compiler constant'
        : symbol.declarationScope === ScopeKind.Module ? 'module variable'
        : 'local variable';

    let result = `${documentation}`
        + (scopeLabel ? `\n\n**Symbol:** ${scopeLabel}` : '')
        + `\n\n**Type:** \`${formatSemanticType(symbol.type)}\``;

    if (displaySignature) {
        result += `\n\n**Signature:** \`${displaySignature}\``;
    }

    if (symbol.assignmentProtected) {
        result += '\n\n**Assignment protection:** `INV`';
    }

    if (symbol.global) {
        result += '\n\n**Global object**';
    }

    // Values describe the bound declaration, not the current runtime value
    // or the value of an individual selected array element.
    const constantValue = semanticContext.namedConstantValues.get(symbol);
    result = constantValue
        ? appendSemanticConstantValue(result, constantValue)
        : appendSemanticInitialValue(result, semanticContext.initialValues.get(symbol));

    return appendSemanticPresetValues(result, semanticContext.semaPresetValues.get(symbol));
}

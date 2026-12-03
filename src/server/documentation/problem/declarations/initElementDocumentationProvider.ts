// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceValue } from "../../../core/sourceValue";
import { AstLookupResult } from "../../../ast/astLookupResult";

import { DocumentationProvider } from "../../documentationProvider";
import { appendSemanticSymbolDocumentation } from "../../semanticSymbolDocumentation";
import { inlineCode } from '../../markdownUtils';
import type { CallSignatureIndex } from '../../../semantic/callSignatureIndex';
import { formatCallSignatures } from '../../callSignatureFormatting';

import type { SemanticContext } from "../../../semantic/semanticContext";

import { InitElementNode } from "../../../ast/problem/declarations/initElementNode";

export class InitElementDocumentationProvider
    extends DocumentationProvider<InitElementNode> {

    override getDocumentation(
        node: InitElementNode,
        lookup: AstLookupResult,
        semanticContext?: SemanticContext,
        callSignatures?: CallSignatureIndex
    ): string | undefined {

        switch (node.value.kind) {
            case 'nil':
                return lookup.element === node.value.keyword
                    ? '# NIL\n\nNull reference constant.'
                    : undefined;


            case "constantFixedExpression":
                return undefined;

            case "identifier":
                if (lookup.element === node.value.identifier) {
                    return this.getIdentifierDocumentation(
                        node.value.identifier,
                        semanticContext,
                        callSignatures
                    );
                }

                break;

            case "floatingPoint":

                if (lookup.element === node.value.literal) {
                    return `
# FLOAT initialization value

Floating-point constant ${inlineCode(node.value.literal.value)}.
`;
                }

                break;

            case "characterString":

                if (node.value.literals.includes(lookup.element as SourceValue<string>)) {
                    return `
# Character initialization value

Character string constant in an initialization list.
`;
                }

                break;

            case "bitString":

                if (lookup.element === node.value.literal) {
                    return `
# BIT initialization value

Bit string constant ${inlineCode(node.value.literal.value)}.
`;
                }

                break;

            case "clock":
            case "duration":
            case "signedConstantExpression":
                return undefined;
        }

        return undefined;
    }

    private getIdentifierDocumentation(
        identifier: SourceValue<string>,
        semanticContext?: SemanticContext,
        callSignatures?: CallSignatureIndex
    ): string {
        const documentation = `# ${inlineCode(identifier.value)}`;
        const symbol = semanticContext?.bindings.get(identifier);
        if (!symbol || !semanticContext) {
            return `${documentation}\n\nIdentifier used in an initialization list.`;
        }
        const text = appendSemanticSymbolDocumentation(documentation, symbol, semanticContext,
            formatCallSignatures(callSignatures?.getForElement(identifier)));
        return semanticContext.referenceInitializerIdentifiers.has(identifier)
            ? `${text}\n\nUsed as a reference target.` : text;
    }
}

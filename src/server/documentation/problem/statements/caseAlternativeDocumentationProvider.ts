// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from "../../../ast/astLookupResult";
import { CaseAlternativeNode } from "../../../ast/problem/statements/caseAlternativeNode";
import { DocumentationProvider } from "../../documentationProvider";
import { md, pearlCode } from "../../markdownUtils";

export class CaseAlternativeDocumentationProvider extends DocumentationProvider<CaseAlternativeNode> {

    override getDocumentation(node: CaseAlternativeNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.altKeyword) {
            const selector = node.caseSelectorText();
            const caseContext = selector === undefined
                ? ""
                : `\n\nCorresponding CASE selector:\n\n${pearlCode(`CASE ${selector}`)}\n`;

            if (node.caseListTokens) {
                return md`
# ALT – indexed

Alternative selected when the CASE value matches one of the listed values or ranges.
` + `\n\n${pearlCode(`ALT ${node.caseListText()}`)}\n` + caseContext;
            }
            return md`
# ALT – alternative ${node.position}

Positional alternative **${node.position}** of the CASE statement.
` + caseContext;
        }

        if (node.caseListTokens?.includes(lookup.element as typeof node.altKeyword)) {
            return md`
# ALT case list

Selection values and range bounds must be constant and compatible with the CASE selector type.
`;
        }
        return undefined;
    }
}

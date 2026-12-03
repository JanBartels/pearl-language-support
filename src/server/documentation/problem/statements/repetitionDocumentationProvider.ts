// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from "../../../ast/astLookupResult";
import { RepetitionNode } from "../../../ast/problem/statements/repetitionNode";
import { DocumentationProvider } from "../../documentationProvider";
import { md, pearlCode } from "../../markdownUtils";

export class RepetitionDocumentationProvider extends DocumentationProvider<RepetitionNode> {

    override getDocumentation(node: RepetitionNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.repeatKeyword) {
            return md`
# REPEAT

Starts a repetition body with its own scope.
`;
        }

        if (lookup.element === node.endKeyword) {
            return md`
# END – Repetition

Closes the repetition introduced by:
` + `\n\n${pearlCode(node.headerText())}\n`;
        }

        if (lookup.element === node.endIdentifier) {
            return md`
# Repetition identifier

Names this repetition for EXIT statements.
`;
        }

        return undefined;
    }
}

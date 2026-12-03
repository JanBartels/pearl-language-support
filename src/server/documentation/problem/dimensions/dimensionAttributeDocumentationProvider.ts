// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DocumentationProvider } from "../../documentationProvider";
import { AstLookupResult } from "../../../ast/astLookupResult";
import { md } from "../../markdownUtils";

import { DimensionAttributeNode } from "../../../ast/problem/dimensions/dimensionAttributeNode";

export class DimensionAttributeDocumentationProvider
    extends DocumentationProvider<DimensionAttributeNode> {

    override getDocumentation(
        node: DimensionAttributeNode,
        lookup: AstLookupResult
    ): string | undefined {

        // DimensionAttributeNode has no keyword SourceValue of its own.
        // Its children own the source ranges used for documentation lookup.
        if (lookup.node !== node) {
            return undefined;
        }

        return md`
# Array dimensions

Each dimension specifies an upper bound and optionally a lower bound (default: 1).

Examples:

\`\`\`pearl
DCL A(10) FIXED;
DCL B(1:10, 0:9) FIXED;
\`\`\`
`;
    }

}

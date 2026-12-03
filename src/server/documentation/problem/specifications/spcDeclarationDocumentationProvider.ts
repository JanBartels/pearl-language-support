// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { SpcDeclarationNode } from '../../../ast/problem/specifications/spcDeclarationNode';
import { DocumentationProvider } from '../../documentationProvider';
import { md } from '../../markdownUtils';

export class SpcDeclarationDocumentationProvider extends DocumentationProvider<SpcDeclarationNode> {
    override getDocumentation(node: SpcDeclarationNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element !== node.keyword) {
            return undefined;
        }

        return md`
# ${node.keyword.value}

Specifies an object or a procedure without defining it.

Use GLOBAL to access objects or procedures defined in another module.
A local procedure can be specified before its definition. A system dation
or a task can also be specified without GLOBAL.

Examples:

\`\`\`pearl
SPC Output ENTRY(FIXED, FLOAT IDENT) GLOBAL;
SPC ProcPointer REF PROC(FIXED) GLOBAL;
\`\`\`
`;
    }
}

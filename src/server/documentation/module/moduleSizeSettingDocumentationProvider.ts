// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../ast/astLookupResult';
import { ModuleSizeSettingNode } from '../../ast/module/moduleSizeSettingNode';
import { DocumentationProvider } from '../documentationProvider';
import { md } from '../markdownUtils';

const OPTIONS = md`
**Syntax:**

\`\`\`pearl
S=$6500;
S=6500;
SC=$6500;
SC=6500;
S=$6500,CODE=$100000,VAR=$200000;
SC=$6500,CODE=$100000,VAR=$200000;
\`\`\`

All sizes and addresses are **hexadecimal**, even without \`$\`.
\`6500\` and \`$6500\` denote the same value (25856 decimal).
The default without \`S\` or \`SC\` is \`$2000\`.

\`CODE\` and \`VAR\` must appear together in this order.
For ROM code, they specify the EPROM code address and the RAM address of module variables.
`;

export class ModuleSizeSettingDocumentationProvider extends DocumentationProvider<ModuleSizeSettingNode> {
    override getDocumentation(node: ModuleSizeSettingNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.keyword) {
            return md`# ${node.keyword.value} — reserved module size

\`S\` specifies the reserved module size for the RTOS-UH loader.
\`SC\` also clears the reserved memory on loading, **not before every program start**.

` + '\n\n' + OPTIONS;
        }
        if (lookup.element === node.size) {
            return md`# Module size (hexadecimal)

**Value:** \`${node.size.value}\`

The hexadecimal size limits the module size calculated by the compiler.
A leading \`$\` is optional.
`;
        }
        if (lookup.element === node.codeKeyword || lookup.element === node.codeAddress) {
            return md`# CODE — ROM code address

\`CODE\` specifies the starting address of code in EPROM.
Requires \`VAR\` in an \`S\` or \`SC\` statement.
`;
        }
        if (lookup.element === node.varKeyword || lookup.element === node.varAddress) {
            return md`# VAR — RAM variable address

\`VAR\` specifies the starting address of module variables in RAM.
Requires \`CODE\`.
`;
        }
        return undefined;
    }
}

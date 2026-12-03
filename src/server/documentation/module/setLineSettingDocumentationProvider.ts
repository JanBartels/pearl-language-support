// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../ast/astLookupResult';
import { SetLineSettingNode } from '../../ast/module/setLineSettingNode';
import { DocumentationProvider } from '../documentationProvider';
import { md } from '../markdownUtils';

export class SetLineSettingDocumentationProvider extends DocumentationProvider<SetLineSettingNode> {
    override getDocumentation(node: SetLineSettingNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.keyword) {
            return md`# SETLINE — line number and module ID

Sets the compiler listing line number and optionally the module ID before \`MODULE\`.

\`\`\`pearl
SETLINE=1000;  ! Start listing at line 1000
SETLINE=1,453; ! Start listing at line 1; module ID is 453
\`\`\`

Line markers are limited to approximately 32000. Module IDs above 29999
are reserved for certain software packages.

Editor source positions are unaffected.`;
        }
        if (lookup.element === node.firstLine) {
            return md`# SETLINE — initial line number

\`${node.firstLine.value}\` is the starting line number for the compiler listing and line markers
(approximate limit: 32000).

Editor source positions are unaffected.`;
        }
        if (lookup.element === node.moduleId) {
            return md`# SETLINE — module ID

Module ID \`${node.moduleId.value}\`. Used for runtime diagnostics when line marking is enabled.

IDs above 29999 are reserved; avoid using them.`;
        }
        return undefined;
    }
}

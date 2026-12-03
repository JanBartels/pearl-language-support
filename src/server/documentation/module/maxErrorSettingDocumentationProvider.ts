// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../ast/astLookupResult';
import { MaxErrorSettingNode } from '../../ast/module/maxErrorSettingNode';
import { DocumentationProvider } from '../documentationProvider';
import { md } from '../markdownUtils';

export class MaxErrorSettingDocumentationProvider extends DocumentationProvider<MaxErrorSettingNode> {
    override getDocumentation(node: MaxErrorSettingNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element !== node.keyword && lookup.element !== node.maximum) return undefined;
        return md`# MAXERR — compiler error limit

Sets the error limit for the RTOS-UH compiler before \`MODULE\`.

\`\`\`pearl
MAXERR=10; ! Stop at the eleventh compiler error
MAXERR=0;  ! Stop at the first compiler error
\`\`\`

**Value:** \`${node.maximum.value}\`

This setting does not limit editor diagnostics.`;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DocumentationProvider } from '../../documentationProvider';
import { AstLookupResult } from '../../../ast/astLookupResult';
import { md, inlineCode } from '../../markdownUtils';
import { AlphicDationSystemDeclarationNode } from '../../../ast/system/declarations/alphicDationSystemDeclationNode';

export class AlphicDationDocumentationProvider
    extends DocumentationProvider<AlphicDationSystemDeclarationNode> {

    override getDocumentation(
        node: AlphicDationSystemDeclarationNode,
        lookup: AstLookupResult
    ): string | undefined {

        if (lookup.element===node.name) {
            return `# ${inlineCode(node.name.value)}\n\n**Symbol:** ALPHIC system dation`;
        }

        if (lookup.element===node.systemName) {
            return md`
# System device

**Device:** \`${node.systemName.value}\`
`;
        }

        if (lookup.element===node.direction) {
            return md`
# Transfer direction

**Direction:** \`${node.direction.value}\`

Allowed directions:

- \`->\`  output
- \`<-\`  input
- \`<->\` bidirectional
`;
        }

        if (lookup.element===node.tfu) {
            return md`
# TFU

**Value:** \`${node.tfu.value}\`

Its interpretation depends on the selected device.
`;
        }

        if (lookup.element===node.neFlag) {
            return md`
# NE

The **NE** option is **${node.neFlag.value ? "enabled" : "disabled"}**.
`;
        }

        if (lookup.element===node.mb) {
            return md`
# MB

**Value:** \`${node.mb.value}\`

Its interpretation depends on the selected device.
`;
        }

        if (lookup.element===node.ai) {
            return md`
# AI

**Value:** \`${node.ai.value}\`

Its interpretation depends on the selected device.
`;
        }

        return undefined;
    }

}

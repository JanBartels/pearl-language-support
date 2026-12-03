// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DocumentationProvider } from '../../documentationProvider';
import { AstLookupResult } from '../../../ast/astLookupResult';
import { md, inlineCode } from '../../markdownUtils';
import { InterruptSystemDeclarationNode } from '../../../ast/system/declarations/interruptSystemDeclarationNode';

export class InterruptDocumentationProvider
    extends DocumentationProvider<InterruptSystemDeclarationNode> {

    override getDocumentation(
        node: InterruptSystemDeclarationNode,
        lookup: AstLookupResult
    ): string | undefined {

        if (lookup.element===node.keyword) {
            return md`
# INTERRUPT

Declares an interrupt system object.
`;
        }

        if (lookup.element===node.name) {
            return `# ${inlineCode(node.name.value)}\n\n**Symbol:** system interrupt`;
        }

        if (lookup.element===node.mask) {
            return md`
# Event mask

The event mask \`${node.mask.value}\` specifies which interrupt
source is associated with this declaration.
`;
        }

        return undefined;
    }

}

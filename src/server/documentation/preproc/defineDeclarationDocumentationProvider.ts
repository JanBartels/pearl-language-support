// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DocumentationProvider } from '../documentationProvider';
import type { DefineDeclarationNode } from '../../ast/preproc/defineDeclarationNode';
import type { AstLookupResult } from '../../ast/astLookupResult';

export class DefineDeclarationDocumentationProvider extends DocumentationProvider<DefineDeclarationNode> {
    override getDocumentation(node: DefineDeclarationNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.keyword) {
            return '# #DEFINE\n\nDefines a named compiler constant.\n\n```pearl\n#DEFINE Limit = 100;\n```';
        }
        if (lookup.element === node.name) return `Named constant \`${node.name.value}\`.`;
        return undefined;
    }
}

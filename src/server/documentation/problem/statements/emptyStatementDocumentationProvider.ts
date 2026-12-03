// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { EmptyStatementNode } from '../../../ast/problem/statements/emptyStatementNode';
import { DocumentationProvider } from '../../documentationProvider';

export class EmptyStatementDocumentationProvider extends DocumentationProvider<EmptyStatementNode> {
    override getDocumentation(node: EmptyStatementNode, lookup: AstLookupResult): string | undefined {
        return lookup.element === node.semicolon
            ? '# Empty statement\n\n`;` is an executable statement with no effect and can be labeled as a jump target.'
            : undefined;
    }
}

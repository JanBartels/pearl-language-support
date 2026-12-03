// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DocumentationProvider } from '../../documentationProvider';
import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { SynchronizationStatementNode } from '../../../ast/problem/statements/synchronizationStatementNode';

const descriptions: Record<string, string> = {
    REQUEST: 'Acquires one or more SEMA objects. The task waits if the request cannot be satisfied immediately.',
    RELEASE: 'Releases one or more SEMA objects.',
    ENTER: 'Enters a BOLT-protected region for shared access.',
    LEAVE: 'Leaves a previously entered BOLT-protected region.',
    RESERVE: 'Reserves one or more BOLT-protected regions for exclusive access.',
    FREE: 'Releases previously reserved BOLT-protected regions.'
};

export class SynchronizationStatementDocumentationProvider extends DocumentationProvider<SynchronizationStatementNode> {
    override getDocumentation(node: SynchronizationStatementNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element !== node.keyword) return undefined;
        const operation = node.keyword.value;
        const description = descriptions[operation];
        if (!description) return undefined;
        return `# ${operation}\n\n${description}\n\nRequires ${operation === 'REQUEST' || operation === 'RELEASE' ? 'SEMA' : 'BOLT'} operands.`;
    }
}

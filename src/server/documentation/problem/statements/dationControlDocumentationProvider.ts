// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { DationControlStatementNode } from '../../../ast/problem/statements/dationControlStatementNode';
import type { DationControlOptionNode } from '../../../ast/problem/statements/dationControlOptionNode';
import { DocumentationProvider } from '../../documentationProvider';

const help: Readonly<Record<string, string>> = {
    OPEN: 'Opens a DATION. BY can specify the file name, existence conditions and exclusive access.',
    CLOSE: 'Closes a DATION. BY PRM preserves the file; BY CAN deletes it.',
    BY: 'Introduces OPEN or CLOSE options.',
    IDF: '`IDF(Name)` specifies the file name or pathlist using a CHARACTER expression.',
    NEW: 'The file must not already exist.',
    OLD: 'The file must already exist.',
    ANY: 'Opens an existing file or creates a new file.',
    EXCLUSIVE: 'Opens the file for exclusive access by the calling task (after NEW, OLD or ANY).',
    CAN: 'Closes the DATION and deletes the associated file.',
    PRM: 'Closes the DATION and preserves the associated file.'
};

/** Shared keyword documentation; referenced operands use their existing symbol hover. */
export class DationControlDocumentationProvider extends DocumentationProvider<
    DationControlStatementNode | DationControlOptionNode
> {
    override getDocumentation(
        node: DationControlStatementNode | DationControlOptionNode,
        lookup: AstLookupResult
    ): string | undefined {
        const token = lookup.element === node.keyword
            ? node.keyword
            : 'byKeyword' in node && lookup.element === node.byKeyword
                ? node.byKeyword : undefined;
        if (!token) return undefined;
        const description = help[token.value];
        return description ? `# ${token.value}\n\n${description}` : undefined;
    }
}

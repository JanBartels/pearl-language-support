// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { BinaryTransferStatementNode } from '../../../ast/problem/statements/binaryTransferStatementNode';
import type { BinaryTransferSFormatNode } from '../../../ast/problem/statements/binaryTransferSFormatNode';
import { DocumentationProvider } from '../../documentationProvider';

const help: Readonly<Record<string, string>> = {
    READ: 'Reads data objects in their internal binary representation from a DATION, with WAIT. The error status can be obtained using ST(DATION).',
    WRITE: 'Writes values in their internal binary representation to a DATION, with WAIT. The error status can be obtained using ST(DATION).',
    FROM: 'Specifies the source DATION for READ.',
    TO: 'Specifies the destination DATION for WRITE.',
    BY: 'Introduces optional S formats controlling the transfer length of individual data objects.',
    S: '`S(Length)` uses a writable FIXED(31) variable to limit the number of bytes transferred and then stores the actual byte count in that variable. S formats correspond to data objects in order; objects without an S format have no explicit length limit.'
};

export class BinaryTransferDocumentationProvider extends DocumentationProvider<
    BinaryTransferStatementNode | BinaryTransferSFormatNode
> {
    override getDocumentation(
        node: BinaryTransferStatementNode | BinaryTransferSFormatNode,
        lookup: AstLookupResult
    ): string | undefined {
        const token = lookup.element === node.keyword
            ? node.keyword
            : 'directionKeyword' in node && lookup.element === node.directionKeyword
                ? node.directionKeyword
                : 'byKeyword' in node && lookup.element === node.byKeyword
                    ? node.byKeyword : undefined;
        if (!token) return undefined;
        const description = help[token.value];
        return description ? `# ${token.value}\n\n${description}` : undefined;
    }
}

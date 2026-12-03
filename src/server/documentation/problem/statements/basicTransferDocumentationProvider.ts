// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { BasicTransferStatementNode } from '../../../ast/problem/statements/basicTransferStatementNode';
import { DocumentationProvider } from '../../documentationProvider';

/** Documentation belongs to the statement AST, not to a separate LSP handler. */
export class BasicTransferDocumentationProvider extends DocumentationProvider<BasicTransferStatementNode> {
    override getDocumentation(node: BasicTransferStatementNode,
        lookup: AstLookupResult): string | undefined {
        const token = lookup.element === node.keyword ? node.keyword
            : lookup.element === node.directionKeyword ? node.directionKeyword
            : lookup.element === node.unsupportedBy ? node.unsupportedBy : undefined;
        if (!token) return undefined;
        switch (token.value) {
            case 'TAKE':
                return '# TAKE\n\nReads process data from a BASIC DATION. The data list may be empty or contain multiple writable targets. RTOS-UH permits whole arrays, including multidimensional arrays and arrays of structures, but not individual whole structures or array slices. Direct hardware access may have side effects.';
            case 'SEND':
                return '# SEND\n\nTransfers values to a BASIC DATION. The data list may be empty or contain multiple expressions. RTOS-UH permits individual array elements, but not whole arrays, structures or array slices. Transfers may access hardware directly.';
            case 'FROM':
                return '# FROM\n\nTAKE requires a BASIC DATION with direction IN or INOUT.';
            case 'TO':
                return '# TO\n\nSEND requires a BASIC DATION with direction OUT or INOUT.';
            case 'BY':
                return '# BY\n\nRTOS-UH does not allow a BY clause with TAKE or SEND.';
            default:
                return undefined;
        }
    }
}

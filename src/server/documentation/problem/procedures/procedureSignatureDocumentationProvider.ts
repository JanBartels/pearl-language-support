// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { ProcedureSignatureNode } from '../../../ast/problem/procedures/procedureSignatureNode';
import { DocumentationProvider } from '../../documentationProvider';

export class ProcedureSignatureDocumentationProvider extends DocumentationProvider<ProcedureSignatureNode> {
    override getDocumentation(node: ProcedureSignatureNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.keyword) {
            return `# ${node.keyword.value}\n\nSpecifies a ${node.returnsKeyword ? 'function' : 'procedure'} signature.`
                + (node.keyword.value.endsWith('_C')
                    ? '\n\nUses the C calling convention (RTOS-UH).' : '');
        }
        if (lookup.element === node.returnsKeyword) {
            return '# RETURNS\n\nSpecifies the result type of the function.';
        }
        return undefined;
    }
}

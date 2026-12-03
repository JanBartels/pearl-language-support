// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { ProcedureParameterTypeNode } from '../../../ast/problem/declarations/procedureParameterTypeNode';
import { DocumentationProvider } from '../../documentationProvider';

export class ProcedureParameterTypeDocumentationProvider
    extends DocumentationProvider<ProcedureParameterTypeNode> {
    override getDocumentation(node: ProcedureParameterTypeNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.keyword) {
            switch (node.keyword.value) {
                case 'SEMA': return '# SEMA\n\nSemaphore parameter.';
                case 'BOLT': return '# BOLT\n\nBolt parameter for shared or exclusive access.';
                case 'INTERRUPT':
                case 'IRPT': return `# ${node.keyword.value}\n\nInterrupt parameter.`;
                case 'SIGNAL': return '# SIGNAL\n\nSignal parameter.';
                case 'DATION': return '# DATION\n\nDation parameter. Direction and transfer class specify the required capabilities.';
            }
        }
        if (!node.qualifiers.some(qualifier => qualifier === lookup.element)) return undefined;
        const qualifier = lookup.element.value;
        if (qualifier === 'IN' || qualifier === 'OUT' || qualifier === 'INOUT') {
            return `# ${qualifier}\n\nTransfer direction of the dation parameter.`;
        }
        if (qualifier === 'CONTROL' || (qualifier === 'ALL' && node.qualifiers.some(
            (token, index) => token === lookup.element && node.qualifiers[index - 1]?.value === 'CONTROL'))) {
            return '# CONTROL(ALL)\n\nCompatibility attribute for dations.';
        }
        if (qualifier === 'ALPHIC' || qualifier === 'BASIC' || qualifier === 'ALL') {
            return `# ${qualifier}\n\nTransfer class of the dation parameter.`;
        }
        return undefined;
    }
}

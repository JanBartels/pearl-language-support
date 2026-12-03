// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../../ast/astLookupResult';
import { AssignmentNode } from '../../../ast/problem/statements/assignmentNode';
import { DocumentationProvider } from '../../documentationProvider';

/** Documentation for the assignment operator, not for its operands. */
export class AssignmentDocumentationProvider extends DocumentationProvider<AssignmentNode> {
    override getDocumentation(node: AssignmentNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.contOperator) {
            return '# CONT assignment\n\nAssigns to the referenced object rather than to the reference variable itself.';
        }
        return lookup.element === node.operator
            ? '# Assignment\n\nAssigns the value of the right-hand expression to the target on the left. The target must be writable and the types must be assignment-compatible.'
            : undefined;
    }
}

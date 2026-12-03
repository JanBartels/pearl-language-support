// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstNode } from '../ast/astNode';
import { ProcedureDeclarationNode } from '../ast/problem/declarations/procedureDeclarationNode';
import { OperatorDeclarationNode } from '../ast/problem/declarations/operatorDeclarationNode';
import { TaskDeclarationNode } from '../ast/problem/declarations/taskDeclarationNode';
import type { SemanticCallable } from './semanticCallModel';

export type CallableBodyNode = ProcedureDeclarationNode | OperatorDeclarationNode | TaskDeclarationNode;

function isCallableBody(node: AstNode): node is CallableBodyNode {
    return node instanceof ProcedureDeclarationNode || node instanceof OperatorDeclarationNode
        || node instanceof TaskDeclarationNode;
}

/** Walk syntax ownership, not scope ownership: BLOCK/REPEAT are not callers.
 * A declaration header is not a body, even if it is inside another PROC.
 * Includes need no special treatment: their AST children belong to the
 * containing expanded body. Do not skip a rejected inner declaration and
 * silently attribute its calls to an outer body. */
export function enclosingCallableBody(node: AstNode): CallableBodyNode | undefined {
    for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
        if (isCallableBody(parent)) return parent.body.includes(child) ? parent : undefined;
    }
    return undefined;
}

/** Structural projection only. The semantic producer must decide whether
 * the declaration is accepted before publishing this descriptor. */
export function describeCallableBody(node: CallableBodyNode): SemanticCallable | undefined {
    if (node instanceof OperatorDeclarationNode) {
        if (!node.operator) return undefined;
        return { kind: 'operator', implementation: 'body', declaration: node.operator,
            start: node.keyword, ...(node.endKeyword ? { end: node.endKeyword } : {}) };
    }
    return { kind: node instanceof TaskDeclarationNode ? 'task' : 'procedure',
        implementation: 'body', declaration: node.name, start: node.name,
        ...(node.endKeyword ? { end: node.endKeyword } : {}) };
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstNode } from '../ast/astNode';
import type { ModuleSettingNode } from '../ast/module/moduleSettingNode';
import type { ProcedureDeclarationNode } from '../ast/problem/declarations/procedureDeclarationNode';
import type { OperatorDeclarationNode } from '../ast/problem/declarations/operatorDeclarationNode';
import type { TaskDeclarationNode } from '../ast/problem/declarations/taskDeclarationNode';
import type { SourceValue } from '../core/sourceValue';

/** Optional synchronous notifications for committed grammar productions.
 * Lookahead and temporary expression parsers must never emit these events.
 * The parser neither reads semantic results nor owns the semantic state.
 */
export interface ParserSemanticEvents {
    enterModule(keyword: SourceValue<string>, settings: readonly ModuleSettingNode[]): void;
    enterProcedure(header: Pick<ProcedureDeclarationNode, 'name' | 'global' | 'parameters'>): void;
    enterOperator(header: Pick<OperatorDeclarationNode, 'keyword' | 'parameters'>): void;
    enterTask(header: Pick<TaskDeclarationNode, 'name' | 'global' | 'mainKeyword'>): void;
    enterBlock(): void;
    enterRepetition(variable: SourceValue<string> | undefined): void;
    leaveScope(node: AstNode): void;
    processNode(node: AstNode): void;
    reserveLabels(names: readonly SourceValue<string>[]): void;
}

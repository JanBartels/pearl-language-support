// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstKind } from '../ast/astKind';
import type { DefineDeclarationNode } from '../ast/preproc/defineDeclarationNode';
import type { SpcDeclarationNode } from '../ast/problem/specifications/spcDeclarationNode';
import type { LabeledStatementNode } from '../ast/problem/statements/labeledStatementNode';
import type { AstNode } from '../ast/astNode';
import type { SourceValue } from '../core/sourceValue';
import type { AlphicDationSystemDeclarationNode } from '../ast/system/declarations/alphicDationSystemDeclationNode';
import type { BasicDationSystemDeclarationNode } from '../ast/system/declarations/basicDationSystemDeclarationNode';
import type { InterruptSystemDeclarationNode } from '../ast/system/declarations/interruptSystemDeclarationNode';
import type { TypeDeclarationNode } from '../ast/problem/declarations/typeDeclarationNode';
import type { DclDeclarationNode } from '../ast/problem/declarations/dclDeclarationNode';
import type { TaskDeclarationNode } from '../ast/problem/declarations/taskDeclarationNode';
import type { OperatorDeclarationNode } from '../ast/problem/declarations/operatorDeclarationNode';
import type { ProcedureDeclarationNode } from '../ast/problem/declarations/procedureDeclarationNode';
import type { FormatDeclarationNode } from '../ast/problem/declarations/formatDeclarationNode';
import type { RepetitionNode } from '../ast/problem/statements/repetitionNode';
import { DeclarationAnalyzer, globalSymbolAttribute } from './declarationAnalyzer';
import type { IndexedDeclaration } from './declarationIndex';
import { createScope, ScopeKind } from './scope';
import type { MutableScope, Scope } from './scope';
import type { SemanticAnalysisState } from './semanticAnalysisState';
import { SemanticTypeKind } from './semanticType';
import type { DationDirection } from './semanticType';
import type { FormatSymbol, LoopControlVariableSymbol, ParameterSymbol, ProcedureSymbol, TaskSymbol } from './symbol';
import { SymbolKind } from './symbolKind';
import type { SystemObjectDeclaration } from './systemObjectIndex';

/** Structural indexing operations, independent of AST traversal and Environments. */
export class DeclarationIndexer {
    private readonly declarationAnalyzer = new DeclarationAnalyzer();

    /** Index this node only; traversal and phase scheduling belong to the caller. */
    indexNode(node: AstNode, parentScope: Scope | undefined, state: SemanticAnalysisState): Scope | undefined {
        if (state.indexedNodes.has(node)) {
            if (state.indexedNodes.get(node) !== parentScope) {
                throw new Error('Indexed AST node has a different enclosing scope.');
            }
            return state.scopes.get(node) ?? parentScope;
        }
        const existingScope = state.scopes.get(node);
        if (existingScope && existingScope.parent !== parentScope) {
            throw new Error('Associated semantic scope has a different parent.');
        }

        if (node.kind === AstKind.ProcedureDeclaration) {
            if (!parentScope) {
                throw new Error('PROC declaration outside semantic scope.');
            }
            const procedure = node as ProcedureDeclarationNode;
            state.procedureSymbols.set(procedure, this.indexProcedureHeader(procedure, parentScope, state));
        }

        if (node.kind === AstKind.TaskDeclaration) {
            if (!parentScope) {
                throw new Error('TASK declaration outside semantic scope.');
            }

            const task = node as TaskDeclarationNode;
            state.taskSymbols.set(task, this.indexTaskHeader(task, parentScope, state));
        }

        let scope = parentScope;
        const scopeKind = this.scopeKindFor(node);

        if (scopeKind !== undefined) {
            scope = existingScope ?? createScope(scopeKind, parentScope);
            this.associateScope(node, scope, state);
        }

        if (node.kind === AstKind.ProcedureDeclaration && scope) {
            this.indexFormalParameters((node as ProcedureDeclarationNode).parameters, scope, state);
        }

        if (node.kind === AstKind.OperatorDeclaration && scope) {
            this.indexFormalParameters((node as OperatorDeclarationNode).parameters, scope, state);
        }

        if (node.kind === AstKind.Repetition) {
            if (!scope) {
                throw new Error('REPEAT declaration outside semantic scope.');
            }

            const repetition = node as RepetitionNode;
            const symbol = this.indexLoopControlVariable(repetition.forClause?.variable, scope, state);
            if (symbol) state.loopControlSymbols.set(repetition, symbol);
        }

        if (node.kind === AstKind.FormatDeclaration) {
            if (!scope) throw new Error('FORMAT declaration outside semantic scope.');
            const format = node as FormatDeclarationNode;
            const existing = state.declarationIndex.index(scope,
                { kind: SymbolKind.Format, name: format.name });
            if (existing) state.reportDuplicateDeclaration(format.name, existing);
            else {
                const symbol: FormatSymbol = { kind: SymbolKind.Format, name: format.name,
                    definition: format.name };
                state.formatSymbols.set(format.name, symbol);
                state.formatListsByName.set(format.name, format.formats);
                (scope as MutableScope).symbols.push(symbol);
            }
        }

        // Preserve source-order reservations for DEFINE also when the public
        // AST-only semantic entry point is used.
        if (scope && node.kind === AstKind.SpcDeclaration) {
            this.reserveSpecificationNames(node as SpcDeclarationNode, scope, state);
        }
        if (scope && node.kind === AstKind.LabeledStatement) {
            this.reserveLabels((node as LabeledStatementNode).labels, scope, state);
        }

        if (node.kind === AstKind.DefineDeclaration) {
            if (!scope) throw new Error('DEFINE declaration outside semantic scope.');
            this.declarationAnalyzer.indexDefineDeclaration(node as DefineDeclarationNode, scope, state);
        }

        if (node.kind === AstKind.TypeDeclaration) {
            if (!scope) {
                throw new Error('TYPE declaration outside semantic scope.');
            }

            this.declarationAnalyzer.indexTypeDeclaration(node as TypeDeclarationNode, scope, state);
        }

        if (node.kind === AstKind.DclDeclaration) {
            if (!scope) {
                throw new Error('DCL declaration outside semantic scope.');
            }

            this.declarationAnalyzer.indexDclDeclaration(node as DclDeclarationNode, scope, state);
        }

        if (node.kind === AstKind.AlphicDationSystemDeclaration
            || node.kind === AstKind.BasicDationSystemDeclaration
            || node.kind === AstKind.InterruptSystemDeclaration) {
            if (!scope) {
                throw new Error('SYSTEM declaration outside semantic scope.');
            }

            this.indexSystemObject(node, scope, state);
        }

        if (scopeKind !== undefined || node.kind === AstKind.DefineDeclaration || node.kind === AstKind.TypeDeclaration
            || node.kind === AstKind.DclDeclaration || node.kind === AstKind.FormatDeclaration
            || node.kind === AstKind.AlphicDationSystemDeclaration
            || node.kind === AstKind.BasicDationSystemDeclaration
            || node.kind === AstKind.InterruptSystemDeclaration) {
            this.recordIndexedNode(node, parentScope, state);
        }
        return scope;
    }

    /** Reservations are not accepted symbols; SPC/label binding remains late. */
    reserveSpecificationNames(node: SpcDeclarationNode, scope: Scope, state: SemanticAnalysisState): void {
        for (const sentence of node.specifications) {
            for (const name of sentence.identifiers.identifiers) state.declarationIndex.reserveName(scope, name);
        }
    }

    reserveLabels(names: readonly SourceValue<string>[], scope: Scope, state: SemanticAnalysisState): void {
        for (let owner: Scope | undefined = scope; owner; owner = owner.parent) {
            if (owner.kind !== ScopeKind.Procedure && owner.kind !== ScopeKind.Task && owner.kind !== ScopeKind.Operator) continue;
            for (const name of names) state.declarationIndex.reserveName(scope, name);
            break;
        }
    }

    /** Record a completed single-node indexing operation. A caller that indexed
     * a header before constructing the node must first associate its scope and
     * symbols using the existing maps. This does not index any children. */
    recordIndexedNode(node: AstNode, parentScope: Scope | undefined, state: SemanticAnalysisState): void {
        const scopeKind = this.scopeKindFor(node);
        if (scopeKind !== undefined) {
            const scope = state.scopes.get(node);
            if (!scope || scope.kind !== scopeKind || scope.parent !== parentScope) {
                throw new Error('Completed indexing requires the associated scope and its enclosing scope.');
            }
        }
        if ((node.kind === AstKind.ProcedureDeclaration && !state.procedureSymbols.has(node as ProcedureDeclarationNode))
            || (node.kind === AstKind.TaskDeclaration && !state.taskSymbols.has(node as TaskDeclarationNode))) {
            throw new Error('Completed indexing requires the indexed declaration header.');
        }
        if (state.indexedNodes.has(node) && state.indexedNodes.get(node) !== parentScope) {
            throw new Error('Indexed AST node has a different enclosing scope.');
        }
        state.indexedNodes.set(node, parentScope);
    }

    /** Associate an already opened scope with its eventual AST owner. */
    associateScope(node: AstNode, scope: Scope, state: SemanticAnalysisState): void {
        if (this.scopeKindFor(node) !== scope.kind) {
            throw new Error('AST node and semantic scope kind do not match.');
        }
        const existing = state.scopes.get(node);
        if (existing && existing !== scope) {
            throw new Error('AST node already has a different semantic scope.');
        }
        state.scopes.set(node, scope);
    }

    /** Only header fields are needed; the caller associates the result with the finished AST node. */
    indexTaskHeader(
        header: Pick<TaskDeclarationNode, 'name' | 'global' | 'mainKeyword'>,
        scope: Scope,
        state: SemanticAnalysisState
    ): TaskSymbol {
        const declaration: IndexedDeclaration = {
            kind: SymbolKind.Task,
            name: header.name
        };

        const existing = state.declarationIndex.index(scope, declaration);

        const symbol: TaskSymbol = {
            kind: SymbolKind.Task,
            name: header.name,
            definition: header.name,
            global: globalSymbolAttribute(header.global),
            main: header.mainKeyword !== undefined
        };

        if (existing) {
            state.reportDuplicateDeclaration(header.name, existing);
            return symbol;
        }

        (scope as MutableScope).symbols.push(symbol);
        return symbol;
    }

    indexProcedureHeader(
        header: Pick<ProcedureDeclarationNode, 'name' | 'global'>,
        scope: Scope,
        state: SemanticAnalysisState
    ): ProcedureSymbol {
        const declaration: IndexedDeclaration = { kind: SymbolKind.Procedure, name: header.name };
        const existing = state.declarationIndex.index(scope, declaration);
        const symbol: ProcedureSymbol = {
            kind: SymbolKind.Procedure,
            name: header.name,
            definition: header.name,
            global: globalSymbolAttribute(header.global)
        };
        if (existing) {
            state.reportDuplicateDeclaration(header.name, existing);
        } else {
            (scope as MutableScope).symbols.push(symbol);
        }
        return symbol;
    }

    indexFormalParameters(
        parameters: ProcedureDeclarationNode['parameters'],
        scope: Scope,
        state: SemanticAnalysisState
    ): void {
        for (const parameter of parameters) {
            for (const name of parameter.identifiers?.identifiers ?? []) {
                const kind = parameter.identKeyword
                    ? SymbolKind.Identification : SymbolKind.Parameter;
                const existing = state.declarationIndex.index(scope, { kind, name });
                if (existing) {
                    state.reportDuplicateDeclaration(name, existing);
                    continue;
                }
                const symbol: ParameterSymbol = {
                    kind, name, definition: name,
                    byIdentification: !!parameter.identKeyword,
                    assignmentProtected: !!parameter.invKeyword
                };
                state.parameterSymbols.set(name, symbol);
                (scope as MutableScope).symbols.push(symbol);
            }
        }
    }

    indexLoopControlVariable(
        identifier: SourceValue<string> | undefined,
        scope: Scope,
        state: SemanticAnalysisState
    ): LoopControlVariableSymbol | undefined {
        if (!identifier) {
            return;
        }

        const declaration: IndexedDeclaration = {
            kind: SymbolKind.LoopControlVariable,
            name: identifier
        };
        const existing = state.declarationIndex.index(scope, declaration);
        if (existing) {
            state.reportDuplicateDeclaration(identifier, existing);
            return;
        }

        const symbol: LoopControlVariableSymbol = {
            kind: SymbolKind.LoopControlVariable,
            name: identifier,
            definition: identifier,
            type: { kind: SemanticTypeKind.Fixed, precision: undefined }
        };

        state.loopControlScopes.set(identifier, scope);
        (scope as MutableScope).symbols.push(symbol);
        return symbol;
    }

    private indexSystemObject(node: AstNode, scope: Scope, state: SemanticAnalysisState): void {
        let declaration: SystemObjectDeclaration;

        switch (node.kind) {
            case AstKind.AlphicDationSystemDeclaration: {
                const dation = node as AlphicDationSystemDeclarationNode;
                declaration = {
                    name: dation.name,
                    type: {
                        kind: SemanticTypeKind.Dation,
                        direction: this.systemDationDirection(dation.direction.value),
                        dationClass: 'ALPHIC'
                    }
                };
                break;
            }

            case AstKind.BasicDationSystemDeclaration: {
                const dation = node as BasicDationSystemDeclarationNode;
                declaration = {
                    name: dation.name,
                    type: {
                        kind: SemanticTypeKind.Dation,
                        direction: this.systemDationDirection(dation.direction.value),
                        dationClass: 'BASIC'
                    }
                };
                break;
            }

            case AstKind.InterruptSystemDeclaration: {
                const interrupt = node as InterruptSystemDeclarationNode;
                declaration = {
                    name: interrupt.name,
                    type: { kind: SemanticTypeKind.Interrupt }
                };
                break;
            }

            default:
                throw new Error(`Unexpected SYSTEM object AST kind: ${node.kind}`);
        }

        const existing = state.systemObjectIndex.index(scope, declaration);
        if (existing) {
            state.reportDuplicateDeclaration(declaration.name, { kind: SymbolKind.DataObject, name: existing.name });
        }
    }

    private systemDationDirection(direction: string): DationDirection {
        switch (direction) {
            case '<-':
                return 'IN';
            case '->':
                return 'OUT';
            default:
                return 'INOUT';
        }
    }

    private scopeKindFor(node: AstNode): ScopeKind | undefined {
        switch (node.kind) {
            case AstKind.Module:
                return ScopeKind.Module;

            case AstKind.TaskDeclaration:
                return ScopeKind.Task;

            case AstKind.ProcedureDeclaration:
                return ScopeKind.Procedure;

            case AstKind.OperatorDeclaration:
                return ScopeKind.Operator;

            case AstKind.Block:
                return ScopeKind.Block;

            case AstKind.Repetition:
                return ScopeKind.Repetition;

            default:
                return undefined;
        }
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DclDeclarationNode } from '../../ast/problem/declarations/dclDeclarationNode';
import { DclDeclarationSentenceNode } from '../../ast/problem/declarations/dclDeclarationSentenceNode';
import { FormalParameterNode } from '../../ast/problem/declarations/formalParameterNode';
import { FormatDeclarationNode } from '../../ast/problem/declarations/formatDeclarationNode';
import { ProblemDataAttributeNode } from '../../ast/problem/declarations/problemDataAttributeNode';
import { ProcedureDeclarationNode } from '../../ast/problem/declarations/procedureDeclarationNode';
import { TaskDeclarationNode } from '../../ast/problem/declarations/taskDeclarationNode';
import { TypeDeclarationNode } from '../../ast/problem/declarations/typeDeclarationNode';
import { OneIdentifierOrListNode } from '../../ast/problem/identifiers/oneIdentifierOrListNode';
import { BlockNode } from '../../ast/problem/statements/blockNode';
import { IfStatementNode } from '../../ast/problem/statements/ifStatementNode';
import { RepetitionNode } from '../../ast/problem/statements/repetitionNode';
import { RepetitionForClauseNode } from '../../ast/problem/statements/repetitionForClauseNode';
import { SimpleTypeNode } from '../../ast/problem/types/simpleTypeNode';
import { ModuleNode } from '../../ast/module/moduleNode';
import { InterruptSystemDeclarationNode } from '../../ast/system/declarations/interruptSystemDeclarationNode';
import { SourceValue } from '../../core/sourceValue';
import { FileSource } from '../../source/fileSource';
import { DeclarationAnalyzer } from '../declarationAnalyzer';
import { DeclarationIndexer } from '../declarationIndexer';
import { checkDataDeclarationShadowing, checkLoopControlVariable,
    validateDataDeclarationShadowing, validateLoopControlVariables } from '../declarationConflictValidator';
import { createEnvironment } from '../environment';
import { createScope, ScopeKind } from '../scope';
import { SemanticAnalysisState } from '../semanticAnalysisState';
import { SemanticDiagnosticCode } from '../semanticDiagnostic';
import { SymbolKind } from '../symbolKind';
import { resolveSymbol } from '../symbolResolver';

const synthetic = (value: string) => SourceValue.synthetic(value);
const fixed = () => new SimpleTypeNode(synthetic('FIXED'), undefined);
function dcl(name: SourceValue<string>): DclDeclarationNode {
    return new DclDeclarationNode(synthetic('DCL'), [new DclDeclarationSentenceNode(
        new OneIdentifierOrListNode(false, [name]), undefined,
        new ProblemDataAttributeNode(undefined, fixed(), undefined, undefined))]);
}
function parameter(name: SourceValue<string>, ident = false): FormalParameterNode {
    return new FormalParameterNode(new OneIdentifierOrListNode(false, [name]),
        undefined, undefined, fixed(), ident ? synthetic('IDENT') : undefined);
}
function names(...values: string[]): SourceValue<string>[] {
    const source = new FileSource('file:///index.pearl', values.join(' '));
    let offset = 0;
    return values.map(value => {
        const result = new SourceValue(value, { source, span: { start: offset, end: offset + value.length } });
        offset += value.length + 1;
        return result;
    });
}

test('scopes and executable headers can be indexed before the AST owners exist', () => {
    const state = new SemanticAnalysisState();
    const indexer = new DeclarationIndexer();
    const moduleScope = createScope(ScopeKind.Module, undefined);
    const moduleEnvironment = createEnvironment(moduleScope, undefined);
    const procName = synthetic('P');
    const procSymbol = indexer.indexProcedureHeader({ name: procName, global: undefined }, moduleScope, state);
    const procScope = createScope(ScopeKind.Procedure, moduleScope);
    const p = parameter(synthetic('Arg'));
    const ident = parameter(synthetic('Other'), true);
    indexer.indexFormalParameters([p, ident], procScope, state);
    const loopScope = createScope(ScopeKind.Repetition, procScope);
    const variable = synthetic('I');
    const loopSymbol = indexer.indexLoopControlVariable(variable, loopScope, state);
    const taskName = synthetic('T');
    const taskSymbol = indexer.indexTaskHeader({ name: taskName, global: undefined,
        mainKeyword: synthetic('MAIN') }, moduleScope, state);
    assert.ok(loopSymbol);
    assert.equal(state.scopes.size, 0);
    assert.equal(state.declarationIndex.lookupInScope(moduleScope, 'P')?.name, procName);
    assert.equal(state.declarationIndex.lookupInScope(procScope, 'Arg')?.kind, SymbolKind.Parameter);
    assert.equal(state.declarationIndex.lookupInScope(procScope, 'Other')?.kind, SymbolKind.Identification);
    assert.equal(state.declarationIndex.lookupInOuterScopes(loopScope, 'P')?.name, procName);
    assert.equal(state.declarationIndex.lookupInScope(loopScope, 'I')?.name, variable);
    assert.equal(taskSymbol.main, true);
    assert.deepEqual(moduleScope.symbols, [procSymbol, taskSymbol]);
    assert.equal(resolveSymbol(moduleEnvironment, 'P'), undefined);
    assert.equal(resolveSymbol(moduleEnvironment, 'T'), undefined);

    const loop = new RepetitionNode([], new RepetitionForClauseNode(synthetic('FOR'), variable),
        undefined, undefined, undefined, undefined, synthetic('REPEAT'), [], undefined, undefined);
    const proc = new ProcedureDeclarationNode(procName, synthetic('PROC'), [p, ident], undefined,
        undefined, undefined, [loop], undefined, undefined, undefined);
    const task = new TaskDeclarationNode(taskName, synthetic('TASK'), undefined, undefined, undefined,
        synthetic('MAIN'), undefined, [], undefined);
    const module = new ModuleNode(synthetic('MODULE'), synthetic('M'));
    indexer.associateScope(module, moduleScope, state);
    indexer.associateScope(proc, procScope, state);
    indexer.associateScope(loop, loopScope, state);
    indexer.associateScope(task, createScope(ScopeKind.Task, moduleScope), state);
    state.procedureSymbols.set(proc, procSymbol);
    state.taskSymbols.set(task, taskSymbol);
    state.loopControlSymbols.set(loop, loopSymbol);
    assert.equal(state.scopes.get(loop)?.parent, procScope);
    assert.equal(state.procedureSymbols.get(proc), moduleScope.symbols[0]);
    assert.equal(state.taskSymbols.get(task), moduleScope.symbols[1]);
    assert.equal(state.loopControlSymbols.get(loop), loopScope.symbols[0]);
    assert.throws(() => indexer.associateScope(proc, moduleScope, state));
    assert.throws(() => indexer.associateScope(proc, createScope(ScopeKind.Procedure, moduleScope), state));
    assert.equal(state.diagnostics.length, 0);
});

test('indexNode indexes only one node; IF shares its scope and siblings stay separate', () => {
    const state = new SemanticAnalysisState();
    const indexer = new DeclarationIndexer();
    const scope = createScope(ScopeKind.Procedure, createScope(ScopeKind.Module, undefined));
    const name = synthetic('Local');
    const local = dcl(name);
    const block = new BlockNode(synthetic('BEGIN'), [local], undefined, undefined);
    const branch = new IfStatementNode(synthetic('IF'), [], undefined, [block], undefined, [], undefined);
    assert.equal(indexer.indexNode(branch, scope, state), scope);
    assert.equal(state.scopes.has(branch), false);
    assert.equal(state.scopes.has(block), false);
    const blockScope = indexer.indexNode(block, scope, state);
    assert.ok(blockScope);
    assert.equal(blockScope.parent, scope);
    assert.equal(state.declarationIndex.lookupInScope(blockScope, 'Local'), undefined);
    assert.equal(indexer.indexNode(local, blockScope, state), blockScope);
    const sibling = createScope(ScopeKind.Block, scope);
    assert.equal(state.declarationIndex.lookupInScope(blockScope, 'Local')?.name, name);
    assert.equal(state.declarationIndex.lookupInScope(sibling, 'Local'), undefined);
    assert.equal(state.declarationIndex.lookupInOuterScopes(sibling, 'Local'), undefined);
});

test('early DCL and FOR conflicts reuse final checks without duplicate diagnostics', () => {
    const state = new SemanticAnalysisState();
    const indexer = new DeclarationIndexer();
    const module = createScope(ScopeKind.Module, undefined);
    const proc = createScope(ScopeKind.Procedure, module);
    const block = createScope(ScopeKind.Block, proc);
    const loop = createScope(ScopeKind.Repetition, proc);
    const [outerName, parameterName, localName, loopName] = names('A', 'A', 'A', 'A');
    assert.ok(outerName && parameterName && localName && loopName);
    indexer.indexNode(dcl(outerName), module, state);
    // Formal parameters may shadow outer names; nested DCL and FOR may not.
    indexer.indexFormalParameters([parameter(parameterName)], proc, state);
    assert.equal(state.diagnostics.length, 0);
    const local = dcl(localName);
    indexer.indexNode(local, block, state);
    assert.ok(indexer.indexLoopControlVariable(loopName, loop, state));
    assert.equal(checkDataDeclarationShadowing(localName, state), true);
    assert.equal(checkLoopControlVariable(loopName, state), true);
    assert.equal(state.rejectedDataDeclarations.has(localName), true);
    assert.equal(state.rejectedLoopControlVariables.has(loopName), true);
    const environment = createEnvironment(block, undefined);
    assert.equal(new DeclarationAnalyzer().analyzeDclDeclaration(local, environment, state), environment);
    validateDataDeclarationShadowing(state);
    validateLoopControlVariables(state);
    assert.deepEqual(state.diagnostics.map(d => d.code), [SemanticDiagnosticCode.DuplicateDeclaration,
        SemanticDiagnosticCode.DuplicateDeclaration]);
    assert.ok(state.diagnostics.every(d => d.relatedLocations?.[0]?.location === parameterName.location));
});

test('a negative early conflict check is rechecked when outer names are indexed later', () => {
    const state = new SemanticAnalysisState();
    const indexer = new DeclarationIndexer();
    const module = createScope(ScopeKind.Module, undefined);
    const proc = createScope(ScopeKind.Procedure, module);
    const loop = createScope(ScopeKind.Repetition, proc);
    const [local, forName, later, laterLoop] = names('A', 'I', 'A', 'I');
    assert.ok(local && forName && later && laterLoop);
    indexer.indexNode(dcl(local), proc, state);
    indexer.indexLoopControlVariable(forName, loop, state);
    assert.equal(checkDataDeclarationShadowing(local, state), false);
    assert.equal(checkLoopControlVariable(forName, state), false);
    assert.equal(state.diagnostics.length, 0);
    indexer.indexNode(dcl(later), module, state);
    indexer.indexNode(dcl(laterLoop), module, state);
    validateDataDeclarationShadowing(state);
    validateLoopControlVariables(state);
    assert.equal(state.rejectedDataDeclarations.has(local), true);
    assert.equal(state.rejectedLoopControlVariables.has(forName), true);
    assert.equal(state.diagnostics.length, 2);
    assert.equal(state.diagnostics[0]?.relatedLocations?.[0]?.location, later.location);
    assert.equal(state.diagnostics[1]?.relatedLocations?.[0]?.location, laterLoop.location);
});

test('different declaration kinds share the same index and preserve existing SYSTEM separation', () => {
    const state = new SemanticAnalysisState();
    const indexer = new DeclarationIndexer();
    const module = createScope(ScopeKind.Module, undefined);
    const [procName, dclName, typeName, formatName, systemName] = names('A', 'A', 'A', 'A', 'A');
    assert.ok(procName && dclName && typeName && formatName && systemName);
    const original = indexer.indexProcedureHeader({ name: procName, global: undefined }, module, state);
    indexer.indexNode(dcl(dclName), module, state);
    indexer.indexNode(new TypeDeclarationNode(synthetic('TYPE'), typeName, undefined, fixed()), module, state);
    indexer.indexNode(new FormatDeclarationNode(formatName, undefined, synthetic('FORMAT'), undefined, undefined), module, state);
    indexer.indexNode(new InterruptSystemDeclarationNode(synthetic('INTERRUPT'), systemName, synthetic('1')), module, state);
    assert.equal(state.declarationIndex.lookupInScope(module, 'A')?.name, procName);
    assert.equal(state.systemObjectIndex.lookupInScope(module, 'A')?.name, systemName);
    assert.deepEqual(module.symbols, [original]);
    assert.deepEqual(state.diagnostics.map(d => d.code), Array(3).fill(SemanticDiagnosticCode.DuplicateDeclaration));
});

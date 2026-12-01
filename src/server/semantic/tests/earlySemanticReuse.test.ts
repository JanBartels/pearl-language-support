// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstKind } from '../../ast/astKind';
import type { AstNode } from '../../ast/astNode';
import type { ModuleNode } from '../../ast/module/moduleNode';
import type { TypeDeclarationNode } from '../../ast/problem/declarations/typeDeclarationNode';
import type { DclDeclarationNode } from '../../ast/problem/declarations/dclDeclarationNode';
import type { ProcedureDeclarationNode } from '../../ast/problem/declarations/procedureDeclarationNode';
import { ProblemCollection } from '../../core/problemCollection';
import { Lexer } from '../../lexer/lexer';
import { Parser } from '../../parser/parser';
import { ConditionalStack } from '../../preproc/conditionalStack';
import { MacroTable } from '../../preproc/macroTable';
import { Preprocessor } from '../../preproc/preprocessor';
import { PreprocessorContext } from '../../preproc/preprocessorContext';
import { PreprocessorConditionalBlockCollection } from '../../preproc/preprocessorConditionalBlockCollection';
import { PreprocessorConditionalBlockStack } from '../../preproc/preprocessorConditionalBlockStack';
import { FileSource } from '../../source/fileSource';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import type { Logger } from '../../utility/logging/logger';
import { DeclarationAnalyzer } from '../declarationAnalyzer';
import { DeclarationIndexer } from '../declarationIndexer';
import { createEnvironment, introduceSymbol } from '../environment';
import { createScope, ScopeKind } from '../scope';
import { SemanticAnalyzer } from '../semanticAnalyzer';
import { SemanticAnalysisState } from '../semanticAnalysisState';
import { SemanticConstantKind } from '../semanticConstantValue';
import { SemanticDiagnosticCode } from '../semanticDiagnostic';
import { SemanticTypeKind } from '../semanticType';
import { resolveSymbol } from '../symbolResolver';
import { SymbolKind } from '../symbolKind';

const logger: Logger = { info() {}, warn() {}, error() {} };
function fixture(body: string) {
    const source = new FileSource('file:///early-reuse.pearl',
        `P=MPC603; SC=2000; MODULE M; PROBLEM; ${body} MODEND;`);
    const problems = new ProblemCollection();
    const context = new PreprocessorContext({} as DocumentRegistry, new MacroTable(),
        new ConditionalStack(), new PreprocessorConditionalBlockStack());
    const stream = Preprocessor.create(new Lexer(source, problems, logger).tokenize(), source,
        context, problems, [], new PreprocessorConditionalBlockCollection(), logger);
    const root = new Parser(stream, problems, logger).parse();
    assert.deepEqual(problems.toArray().map(problem => problem.message), []);
    const module = root.getChildren().find(node => node.kind === AstKind.Module) as ModuleNode;
    assert.ok(module);
    const children = module.problemPart!.getChildren();
    const state = new SemanticAnalysisState();
    const indexer = new DeclarationIndexer();
    const declarations = new DeclarationAnalyzer();
    const scope = createScope(ScopeKind.Module, state.translationUnitScope);
    indexer.associateScope(module, scope, state);
    const empty = createEnvironment(scope, state.initialTranslationUnitEnvironment);
    const complete = () => new SemanticAnalyzer().analyzeWithState(root, state, context.activeBlockComments);
    return { root, module, children, state, indexer, declarations, scope, empty, complete };
}
function asDcl(node: AstNode | undefined): DclDeclarationNode {
    assert.equal(node?.kind, AstKind.DclDeclaration);
    return node as DclDeclarationNode;
}
function asType(node: AstNode | undefined): TypeDeclarationNode {
    assert.equal(node?.kind, AstKind.TypeDeclaration);
    return node as TypeDeclarationNode;
}

test('early TYPE and constants retain their identities, later declarations and references use them', () => {
    const f = fixture(`TYPE Base FIXED(15); TYPE Alias Base;
        DCL A INV Alias INIT(3); DCL B INV FIXED INIT(A + 1);
        DCL Arr(B) FIXED; P: PROC; Arr(1) = A; END;`);
    let env = f.empty;
    for (const raw of f.children.slice(0, 4)) {
        f.indexer.indexNode(raw, f.scope, f.state);
        if (raw.kind === AstKind.TypeDeclaration) {
            env = f.declarations.analyzeEarlyTypeDeclaration(asType(raw), env, f.state);
        } else {
            env = f.declarations.analyzeEarlyDclSentence(asDcl(raw).declarations[0]!, env, f.state);
        }
    }
    const a = resolveSymbol(env, 'A');
    const b = resolveSymbol(env, 'B');
    const alias = resolveSymbol(env, 'Alias');
    assert.ok(a?.kind === SymbolKind.DataObject && b?.kind === SymbolKind.DataObject && alias?.kind === SymbolKind.Type);
    const aValue = f.state.namedConstantValues.get(a);
    const bValue = f.state.namedConstantValues.get(b);
    const aliasDefinition = f.state.typeDefinitions.get(alias);
    const indexedA = f.state.declarationIndex.lookupInScope(f.scope, 'A');
    assert.deepEqual(bValue, { kind: SemanticConstantKind.Fixed, value: 4n });
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    assert.equal(f.state.scopes.get(f.module), f.scope);
    assert.equal(f.state.declarationIndex.lookupInScope(f.scope, 'A'), indexedA);
    assert.equal(result.namedConstantValues.get(a), aValue);
    assert.equal(result.namedConstantValues.get(b), bValue);
    assert.equal(result.typeDefinitions.get(alias), aliasDefinition);
    assert.equal(f.scope.symbols.filter(s => s === a).length, 1);
    assert.equal(f.scope.symbols.filter(s => s === b).length, 1);
    const arr = f.scope.symbols.find(s => s.name.value === 'Arr');
    assert.ok(arr?.kind === SymbolKind.DataObject && arr.type.kind === SemanticTypeKind.Array);
    assert.deepEqual(arr.type.dimensions, [{ lowerBound: 1n, upperBound: 4n }]);
    assert.ok([...result.bindings.values()].filter(s => s === a).length >= 3);
    assert.throws(f.complete, /already entered completion/);
});

test('mixed DCL replays only the early sentence and preserves source-order visibility', () => {
    const f = fixture(`DCL A INV FIXED INIT(3), Var FIXED, B INV FIXED INIT(A + 1);`);
    const node = asDcl(f.children[0]);
    assert.equal(node.declarations.length, 3);
    f.indexer.indexNode(node, f.scope, f.state);
    const env = f.declarations.analyzeEarlyDclSentence(node.declarations[0]!, f.empty, f.state);
    const a = resolveSymbol(env, 'A');
    assert.ok(a?.kind === SymbolKind.DataObject);
    assert.equal(resolveSymbol(env, 'Var'), undefined);
    assert.equal(resolveSymbol(env, 'B'), undefined);
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    assert.equal(f.scope.symbols.filter(s => s.name.value === 'A').length, 1);
    assert.equal(f.scope.symbols.filter(s => s.name.value === 'Var').length, 1);
    assert.equal(f.scope.symbols.filter(s => s.name.value === 'B').length, 1);
    assert.equal(result.bindings.get(node.declarations[0]!.identifiers.identifiers[0]!), a);
    assert.deepEqual([...result.namedConstantValues.values()].map(v => v.kind === SemanticConstantKind.Fixed && v.value), [3n, 4n]);
});

test('failed early evaluation and duplicate indexing do not repeat diagnostics or gain a value later', () => {
    const f = fixture(`DCL Early INV FIXED INIT(Later); DCL Later INV FIXED INIT(7); DCL Later INV FIXED INIT(9);`);
    let env = f.empty;
    for (const raw of f.children) {
        const node = asDcl(raw);
        f.indexer.indexNode(node, f.scope, f.state);
        const previousCount = f.state.diagnostics.length;
        f.indexer.indexNode(node, f.scope, f.state);
        assert.equal(f.state.diagnostics.length, previousCount);
        env = f.declarations.analyzeEarlyDclSentence(node.declarations[0]!, env, f.state);
    }
    const early = resolveSymbol(env, 'Early');
    assert.ok(early?.kind === SymbolKind.DataObject);
    assert.equal(f.state.namedConstantValues.has(early), false);
    const diagnostics = [...f.state.diagnostics];
    const result = f.complete();
    assert.deepEqual(result.diagnostics, diagnostics);
    assert.deepEqual(result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.UnknownIdentifier, SemanticDiagnosticCode.DuplicateDeclaration]);
    assert.equal(result.namedConstantValues.has(early), false);
    assert.equal(result.namedConstantValues.size, 1);
});

test('pre-indexed procedure header and scope are reused while regular parameter typing and local visibility remain correct', () => {
    const f = fixture(`DCL A INV FIXED INIT(3); P: PROC(A FIXED);
        DCL Local INV FIXED INIT(A); DCL Arr(Local) FIXED; Arr(A) = Local; END;`);
    const outer = asDcl(f.children[0]);
    f.indexer.indexNode(outer, f.scope, f.state);
    const env = f.declarations.analyzeEarlyDclSentence(outer.declarations[0]!, f.empty, f.state);
    const proc = f.children[1] as ProcedureDeclarationNode;
    assert.equal(proc.kind, AstKind.ProcedureDeclaration);
    const header = f.indexer.indexProcedureHeader(proc, f.scope, f.state);
    const procScope = createScope(ScopeKind.Procedure, f.scope);
    f.indexer.indexFormalParameters(proc.parameters, procScope, f.state);
    f.indexer.associateScope(proc, procScope, f.state);
    f.state.procedureSymbols.set(proc, header);
    f.indexer.recordIndexedNode(proc, f.scope, f.state);
    const parameterName = proc.parameters[0]!.identifiers!.identifiers[0]!;
    const parameter = f.state.parameterSymbols.get(parameterName)!;
    const indexedParameter = f.state.declarationIndex.lookupInScope(procScope, 'A');
    let localEnv = introduceSymbol(createEnvironment(procScope, introduceSymbol(env, header)), parameter);
    const local = asDcl(proc.body[0]);
    f.indexer.indexNode(local, procScope, f.state);
    localEnv = f.declarations.analyzeEarlyDclSentence(local.declarations[0]!, localEnv, f.state);
    const localSymbol = resolveSymbol(localEnv, 'Local');
    assert.ok(localSymbol?.kind === SymbolKind.DataObject);
    assert.deepEqual(f.state.namedConstantValues.get(localSymbol), { kind: SemanticConstantKind.Fixed, value: 3n });
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    assert.equal(f.state.scopes.get(proc), procScope);
    assert.equal(f.state.declarationIndex.lookupInScope(procScope, 'A'), indexedParameter);
    assert.equal(procScope.symbols.filter(s => s.name.value === 'A').length, 1);
    assert.equal(f.scope.symbols.filter(s => s.name.value === 'P').length, 1);
    const resolvedParameter = f.state.parameterSymbols.get(parameterName)!;
    assert.equal(resolvedParameter.type?.kind, SemanticTypeKind.Fixed);
    assert.equal(result.bindings.get(parameterName), resolvedParameter);
    assert.ok([...result.bindings.values()].filter(s => s === resolvedParameter).length >= 2);
    assert.equal(f.scope.symbols.includes(localSymbol), false);
    assert.equal(procScope.symbols.filter(s => s === localSymbol).length, 1);
});

test('a late shadowing conflict is diagnosed without retroactively changing early constants', () => {
    const f = fixture(`P: PROC; DCL A INV FIXED INIT(3); DCL B INV FIXED INIT(A); END;
        DCL A INV FIXED INIT(9);`);
    const proc = f.children[0] as ProcedureDeclarationNode;
    const procScope = f.indexer.indexNode(proc, f.scope, f.state)!;
    let env = createEnvironment(procScope, f.empty);
    for (const raw of proc.body) {
        const node = asDcl(raw);
        f.indexer.indexNode(node, procScope, f.state);
        env = f.declarations.analyzeEarlyDclSentence(node.declarations[0]!, env, f.state);
    }
    const a = resolveSymbol(env, 'A');
    const b = resolveSymbol(env, 'B');
    assert.ok(a?.kind === SymbolKind.DataObject && b?.kind === SymbolKind.DataObject);
    const result = f.complete();
    assert.equal(f.state.rejectedDataDeclarations.has(a.name), true);
    assert.equal(result.diagnostics.filter(d => d.code === SemanticDiagnosticCode.DuplicateDeclaration).length, 1);
    assert.deepEqual(result.namedConstantValues.get(a), { kind: SemanticConstantKind.Fixed, value: 3n });
    assert.deepEqual(result.namedConstantValues.get(b), { kind: SemanticConstantKind.Fixed, value: 3n });
    assert.equal(result.bindings.get(a.name), a);
});


test('an early invalid parameter reference retains navigation to the final parameter symbol', () => {
    const f = fixture(`P: PROC(Arg FIXED); DCL A INV FIXED INIT(Arg); END;`);
    const proc = f.children[0] as ProcedureDeclarationNode;
    const procScope = f.indexer.indexNode(proc, f.scope, f.state)!;
    const name = proc.parameters[0]!.identifiers!.identifiers[0]!;
    const original = f.state.parameterSymbols.get(name)!;
    const env = introduceSymbol(createEnvironment(procScope, f.empty), original);
    const local = asDcl(proc.body[0]);
    f.indexer.indexNode(local, procScope, f.state);
    f.declarations.analyzeEarlyDclSentence(local.declarations[0]!, env, f.state);
    const use = [...f.state.bindings].find(([source, symbol]) => source !== name && symbol === original)?.[0];
    assert.ok(use);
    const result = f.complete();
    const final = f.state.parameterSymbols.get(name)!;
    assert.notEqual(final, original);
    assert.equal(result.bindings.get(use), final);
    assert.equal(result.bindings.get(name), final);
    assert.deepEqual(result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.ExpectedNamedFixedConstant]);
    assert.equal(result.namedConstantValues.size, 0);
});

test('early declarations without any introduced symbols are still replayed without duplicate diagnostics', () => {
    const f = fixture(`TYPE Bad Missing; DCL A INV Missing INIT(3);`);
    const type = asType(f.children[0]);
    f.indexer.indexNode(type, f.scope, f.state);
    const env = f.declarations.analyzeEarlyTypeDeclaration(type, f.empty, f.state);
    const dcl = asDcl(f.children[1]);
    f.indexer.indexNode(dcl, f.scope, f.state);
    assert.equal(f.declarations.analyzeEarlyDclSentence(dcl.declarations[0]!, env, f.state), env);
    assert.deepEqual(f.state.earlyDeclarations.get(dcl.declarations[0]!)?.introducedSymbols, []);
    assert.throws(() => f.declarations.analyzeEarlyDclSentence(dcl.declarations[0]!, env, f.state), /already analyzed early/);
    const result = f.complete();
    assert.deepEqual(result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.UnknownType, SemanticDiagnosticCode.UnknownType]);
    assert.equal(result.namedConstantValues.size, 0);
    assert.equal(f.scope.symbols.length, 1);
});


test('already evaluated future constants are not visible before their source position during completion', () => {
    const f = fixture(`DCL Early INV FIXED INIT(B), B INV FIXED INIT(3);`);
    const dcl = asDcl(f.children[0]);
    f.indexer.indexNode(dcl, f.scope, f.state);
    const env = f.declarations.analyzeEarlyDclSentence(dcl.declarations[1]!, f.empty, f.state);
    const b = resolveSymbol(env, 'B');
    assert.ok(b?.kind === SymbolKind.DataObject);
    const result = f.complete();
    const early = result.bindings.get(dcl.declarations[0]!.identifiers.identifiers[0]!);
    assert.ok(early?.kind === SymbolKind.DataObject);
    assert.equal(result.namedConstantValues.has(early), false);
    assert.deepEqual(result.namedConstantValues.get(b), { kind: SemanticConstantKind.Fixed, value: 3n });
    assert.deepEqual(result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.UnknownIdentifier]);
});

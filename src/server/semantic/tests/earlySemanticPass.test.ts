// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstKind } from '../../ast/astKind';
import type { AstNode } from '../../ast/astNode';
import type { ModuleNode } from '../../ast/module/moduleNode';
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
import { ScopeKind } from '../scope';
import { SemanticAnalyzer } from '../semanticAnalyzer';
import { SemanticConstantKind } from '../semanticConstantValue';
import { SemanticDiagnosticCode } from '../semanticDiagnostic';
import { resolveSymbol } from '../symbolResolver';
import { SymbolKind } from '../symbolKind';

import { EarlySemanticPass } from '../earlySemanticPass';
import type { ModuleSettingNode } from '../moduleControlResolver';
import type { TaskDeclarationNode } from '../../ast/problem/declarations/taskDeclarationNode';
import type { RepetitionNode } from '../../ast/problem/statements/repetitionNode';
const logger: Logger = { info() {}, warn() {}, error() {} };
function fixture(body: string, modes = '') {
    const source = new FileSource('file:///early-pass.pearl',
        `P=MPC603; SC=2000; ${modes} MODULE M; PROBLEM; ${body} MODEND;`);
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
    const pass = new EarlySemanticPass();
    const settings = root.getChildren().slice(0, root.getChildren().indexOf(module)) as ModuleSettingNode[];
    pass.enterModule(module.keyword, settings);
    const scope = pass.environment!.scope;
    const complete = () => {
        pass.leaveScope(module);
        return new SemanticAnalyzer().analyzeWithState(root, pass.finish(), context.activeBlockComments);
    };
    return { root, module, children, pass, scope, complete };
}
function fixed(pass: EarlySemanticPass, name: string, expected: bigint) {
    const found = pass.lookupConstant(name);
    assert.equal(found.kind, 'constant', name);
    assert.ok(found.kind === 'constant');
    assert.deepEqual(found.value, { kind: SemanticConstantKind.Fixed, value: expected });
    return found.symbol;
}
function statuses(pass: EarlySemanticPass, node: AstNode) {
    return pass.processNode(node).map(d => d.status);
}

test('early pass selects individual scalar declarations and keeps deferred names in the shared index', () => {
    const f = fixture(`TYPE Base FIXED(15); TYPE Alias Base; TYPE Node STRUCT[Next REF Node];
        DCL A INV Alias INIT(3), Var FIXED, B INV FIXED INIT(A + 1), Arr(2) INV FIXED INIT(1,2);
        DCL RefObj REF Node; DCL C INV CHAR(2) INIT('AB'); DCL S INV BIT(1) INIT('1'B1);`);
    const p = f.pass;
    assert.equal(p.lookupConstant('A').kind, 'unknown');
    assert.deepEqual(statuses(p, f.children[0]!), ['analyzed']);
    assert.deepEqual(statuses(p, f.children[1]!), ['analyzed']);
    assert.deepEqual(statuses(p, f.children[2]!), ['deferred']);
    assert.deepEqual(statuses(p, f.children[3]!), ['analyzed', 'deferred', 'analyzed', 'deferred']);
    const a = fixed(p, 'A', 3n);
    const b = fixed(p, 'B', 4n);
    assert.equal(p.lookupConstant('Var').kind, 'not-constant');
    assert.equal(p.lookupConstant('Arr').kind, 'not-constant');
    assert.equal(p.lookupConstant('Node').kind, 'not-constant');
    assert.equal(resolveSymbol(p.environment, 'Var'), undefined);
    assert.equal(p.state.declarationIndex.lookupInScope(f.scope, 'Var')?.kind, SymbolKind.DataObject);
    assert.deepEqual(statuses(p, f.children[4]!), ['deferred']);
    assert.equal(p.lookupConstant('RefObj').kind, 'not-constant');
    assert.deepEqual(statuses(p, f.children[5]!), ['analyzed']);
    assert.equal(p.lookupConstant('C').kind, 'not-constant');
    assert.deepEqual(statuses(p, f.children[6]!), ['analyzed']);
    const bit = p.lookupConstant('S');
    assert.equal(bit.kind, 'constant');
    assert.ok(bit.kind === 'constant');
    assert.deepEqual(bit.value, { kind: SemanticConstantKind.Bit, bits: '1' });
    assert.equal(p.state.earlyDeclarations.size, 6);
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    assert.equal(result.namedConstantValues.get(a)?.kind, SemanticConstantKind.Fixed);
    assert.equal(result.namedConstantValues.get(b)?.kind, SemanticConstantKind.Fixed);
    assert.ok(f.scope.symbols.some(s => s.name.value === 'Var'));
    assert.ok(f.scope.symbols.some(s => s.name.value === 'RefObj'));
});

test('scope events preserve outer constants, local visibility and executable header identity', () => {
    const f = fixture(`DCL A INV FIXED INIT(3);
        P: PROC(A FIXED); DCL Local INV FIXED INIT(A);
            BEGIN DCL Inner INV FIXED INIT(Local); END;
            FOR I FROM 1 TO 2 REPEAT RETURN; END;
        END;
        T: TASK; DCL TaskLocal INV FIXED INIT(A); END;`);
    const p = f.pass;
    p.processNode(f.children[0]!);
    const outer = fixed(p, 'A', 3n);
    const proc = f.children[1] as ProcedureDeclarationNode;
    p.enterProcedure({ name: proc.name, global: proc.global, parameters: proc.parameters });
    assert.equal(p.environment?.scope.kind, ScopeKind.Procedure);
    const procScope = p.environment!.scope;
    const procSymbol = resolveSymbol(p.environment, 'P');
    assert.equal(p.state.scopes.has(proc), false);
    assert.equal(resolveSymbol(p.environment, 'A')?.kind, SymbolKind.Parameter);
    assert.equal(fixed(p, 'A', 3n), outer);
    p.processNode(proc.body[0]!);
    const local = fixed(p, 'Local', 3n);
    const block = proc.body[1]!;
    p.enterBlock();
    const blockScope = p.environment!.scope;
    assert.equal(blockScope.parent, procScope);
    p.processNode(block.getChildren()[0]!);
    const inner = fixed(p, 'Inner', 3n);
    p.leaveScope(block);
    assert.equal(p.lookupConstant('Inner').kind, 'unknown');
    assert.equal(fixed(p, 'Local', 3n), local);
    const loop = proc.body[2] as RepetitionNode;
    p.enterRepetition(loop.forClause?.variable);
    const loopScope = p.environment!.scope;
    assert.equal(resolveSymbol(p.environment, 'I')?.kind, SymbolKind.LoopControlVariable);
    assert.equal(p.lookupConstant('I').kind, 'not-constant');
    p.leaveScope(loop);
    assert.equal(p.lookupConstant('I').kind, 'unknown');
    p.leaveScope(proc);
    assert.equal(p.lookupConstant('Local').kind, 'unknown');
    assert.equal(p.state.procedureSymbols.get(proc), procSymbol);
    const task = f.children[2] as TaskDeclarationNode;
    p.enterTask({ name: task.name, global: task.global, mainKeyword: task.mainKeyword });
    p.processNode(task.body[0]!);
    const taskLocal = fixed(p, 'TaskLocal', 3n);
    p.leaveScope(task);
    assert.equal(p.lookupConstant('TaskLocal').kind, 'unknown');
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    assert.equal(p.state.scopes.get(proc), procScope);
    assert.equal(p.state.scopes.get(block), blockScope);
    assert.equal(p.state.scopes.get(loop), loopScope);
    for (const symbol of [outer, local, inner, taskLocal]) assert.ok(result.namedConstantValues.has(symbol));
});

test('deferred names do not acquire fictitious symbols or cause premature diagnostics', () => {
    const f = fixture(`DCL Var FIXED; DCL Bad INV FIXED INIT(Var); DCL After INV FIXED INIT(Bad);
        TYPE Complex STRUCT[X FIXED]; TYPE Alias Complex; DCL Obj INV Alias INIT(1);`);
    for (const node of f.children) assert.deepEqual(statuses(f.pass, node), ['deferred']);
    assert.deepEqual(f.pass.state.diagnostics, []);
    assert.equal(f.pass.lookupConstant('Bad').kind, 'deferred');
    assert.equal(f.pass.lookupConstant('After').kind, 'deferred');
    assert.equal(f.pass.lookupConstant('Obj').kind, 'deferred');
    assert.equal(f.pass.lookupConstant('Var').kind, 'not-constant');
    const baseline = new SemanticAnalyzer().analyze(f.root);
    const result = f.complete();
    assert.deepEqual(result.diagnostics, baseline.diagnostics);
    assert.equal(result.namedConstantValues.size, 0);
});

test('a later name in the same DCL does not become an early constant or force a deferred evaluation', () => {
    const f = fixture(`DCL Early INV FIXED INIT(Later), Later INV FIXED INIT(7);`);
    const p = f.pass;
    assert.deepEqual(statuses(p, f.children[0]!), ['analyzed', 'analyzed']);
    assert.equal(p.lookupConstant('Early').kind, 'not-constant');
    const later = fixed(p, 'Later', 7n);
    assert.deepEqual(p.state.diagnostics.map(d => d.code), [SemanticDiagnosticCode.UnknownIdentifier]);
    const result = f.complete();
    assert.deepEqual(result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.UnknownIdentifier]);
    assert.equal(result.namedConstantValues.size, 1);
    assert.ok(result.namedConstantValues.has(later));
});

test('SPC and labels reserve names without changing final linkage or label resolution', () => {
    const f = fixture(`SPC Remote FIXED GLOBAL; SPC P PROC;
        DCL A INV FIXED INIT(3); DCL Unresolved INV FIXED INIT(Remote);
        P: PROC; GOTO Done; Done: ; END;`);
    const p = f.pass;
    p.processNode(f.children[0]!);
    p.processNode(f.children[1]!);
    assert.equal(p.state.declarationIndex.lookupReservedName(f.scope, 'Remote')?.value, 'Remote');
    assert.equal(p.state.declarationIndex.lookupInScope(f.scope, 'Remote'), undefined);
    assert.equal(p.lookupConstant('Remote').kind, 'not-constant');
    assert.deepEqual(statuses(p, f.children[2]!), ['analyzed']);
    assert.deepEqual(statuses(p, f.children[3]!), ['deferred']);
    const proc = f.children[4] as ProcedureDeclarationNode;
    p.enterProcedure(proc);
    p.processNode(proc.body[0]!);
    p.processNode(proc.body[1]!);
    const procScope = p.environment!.scope;
    assert.equal(p.state.declarationIndex.lookupReservedName(procScope, 'Done')?.value, 'Done');
    assert.equal(p.state.declarationIndex.lookupInScope(procScope, 'Done'), undefined);
    assert.equal(p.lookupConstant('Done').kind, 'not-constant');
    p.leaveScope(proc);
    assert.equal(p.lookupConstant('Done').kind, 'unknown');
    const baseline = new SemanticAnalyzer().analyze(f.root);
    const result = f.complete();
    assert.deepEqual(result.diagnostics, baseline.diagnostics);
    assert.equal(p.state.declarationIndex.lookupInScope(procScope, 'Done')?.kind, SymbolKind.Label);
    assert.ok([...result.bindings.values()].some(s => s.kind === SymbolKind.Label));
    assert.ok([...result.bindings.values()].some(s => s.kind === SymbolKind.Procedure && s.name.value === 'P'));
});

test('module header controls are available for early time evaluation and reused in completion', () => {
    const f = fixture(`DCL T INV CLOCK INIT(1:02:03.00005), D INV DURATION INIT(0.00005 SEC);`, 'MODE=CLOCK50; MODE=DEBUG;');
    const p = f.pass;
    const configuration = p.state.moduleConfigurationsByScope.get(f.scope);
    assert.ok(configuration);
    assert.deepEqual(configuration.timeResolution, { numerator: 1n, denominator: 20000n });
    assert.deepEqual(statuses(p, f.children[0]!), ['analyzed', 'analyzed']);
    const clock = p.lookupConstant('T');
    const duration = p.lookupConstant('D');
    assert.ok(clock.kind === 'constant' && duration.kind === 'constant');
    assert.deepEqual(p.state.diagnostics, []);
    const baseline = new SemanticAnalyzer().analyze(f.root);
    const result = f.complete();
    assert.equal(p.state.moduleConfigurations.get(f.module), configuration);
    assert.deepEqual(result.moduleConfigurations.get(f.module), configuration);
    assert.equal(result.namedConstantValues.get(clock.symbol), clock.value);
    assert.equal(result.namedConstantValues.get(duration.symbol), duration.value);
    assert.deepEqual([...result.namedConstantValues.values()], [...baseline.namedConstantValues.values()]);
    assert.deepEqual(result.diagnostics, baseline.diagnostics);
    assert.deepEqual(result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.MissingModendDebug]);
});

test('immediate conflicts use the regular validator and an early declaration is not processed twice', () => {
    const f = fixture(`DCL A INV FIXED INIT(3); P: PROC; DCL A INV FIXED INIT(9); END;`);
    const p = f.pass;
    p.processNode(f.children[0]!);
    const a = fixed(p, 'A', 3n);
    assert.throws(() => p.processNode(f.children[0]!), /already processed/);
    assert.throws(() => p.finish(), /still open/);
    const proc = f.children[1] as ProcedureDeclarationNode;
    p.enterProcedure(proc);
    p.processNode(proc.body[0]!);
    assert.equal(fixed(p, 'A', 3n), a);
    assert.throws(() => p.leaveScope(f.module), /does not match/);
    p.leaveScope(proc);
    const result = f.complete();
    assert.deepEqual(result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.DuplicateDeclaration]);
    assert.equal(result.namedConstantValues.size, 1);
    assert.throws(() => p.enterBlock(), /already entered completion/);
});

test('a name reserved by SPC does not allow an unverified early constant to influence subsequent declarations', () => {
    const f = fixture(`SPC Remote FIXED GLOBAL; DCL Remote INV FIXED INIT(3); DCL Derived INV FIXED INIT(Remote);`);
    const p = f.pass;
    p.processNode(f.children[0]!);
    assert.equal(p.lookupConstant('Remote').kind, 'not-constant');
    assert.deepEqual(statuses(p, f.children[1]!), ['deferred']);
    assert.equal(p.lookupConstant('Remote').kind, 'deferred');
    assert.deepEqual(statuses(p, f.children[2]!), ['deferred']);
    assert.equal(p.state.namedConstantValues.size, 0);
    const baseline = new SemanticAnalyzer().analyze(f.root);
    const result = f.complete();
    assert.deepEqual(result.diagnostics, baseline.diagnostics);
    assert.deepEqual([...result.namedConstantValues.values()], [...baseline.namedConstantValues.values()]);
});

test('already failed early declarations do not cause later declarations to be deferred indefinitely', () => {
    const f = fixture(`DCL A INV Missing INIT(3); DCL B INV FIXED INIT(A); TYPE Bad Missing;
        DCL C INV Bad INIT(1); DCL D INV FIXED INIT(C);`);
    for (const node of f.children) assert.deepEqual(statuses(f.pass, node), ['analyzed']);
    assert.equal(f.pass.state.namedConstantValues.size, 0);
    const baseline = new SemanticAnalyzer().analyze(f.root);
    const result = f.complete();
    assert.deepEqual(result.diagnostics, baseline.diagnostics);
    assert.equal(result.namedConstantValues.size, 0);
});

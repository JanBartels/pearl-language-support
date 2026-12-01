// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstKind } from '../../ast/astKind';
import type { ModuleNode } from '../../ast/module/moduleNode';
import { ProblemCollection } from '../../core/problemCollection';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { Parser } from '../../parser/parser';
import { FileSource } from '../../source/fileSource';
import type { Logger } from '../../utility/logging/logger';
import { encodeSemanticGraph, decodeSemanticGraph } from '../../utility/transport/semanticGraphTransport';
import { EarlySemanticPass } from '../earlySemanticPass';
import type { CompilerFamily } from '../compilerConstants';
import { ScopeKind } from '../scope';
import { SemanticAnalyzer } from '../semanticAnalyzer';
import { SemanticAnalysisState } from '../semanticAnalysisState';
import { SemanticConstantKind } from '../semanticConstantValue';
import { SemanticDiagnosticCode } from '../semanticDiagnostic';
import { SymbolKind } from '../symbolKind';
import { SemanticTypeKind } from '../semanticType';
import { resolveSymbol } from '../symbolResolver';

const logger: Logger = { info() {}, warn() {}, error() {} };
function fixture(text: string, family: CompilerFamily) {
    const source = new FileSource('file:///compiler-constants.P', text);
    const problems = new ProblemCollection();
    const stream = new LexerTokenStream(source, problems, logger);
    const state = new SemanticAnalysisState({ compilerFamily: family });
    const pass = new EarlySemanticPass(state);
    return { source, problems, stream, state, pass };
}

test('compiler family constant exists before MODULE, only for the configured compiler family', () => {
    for (const [family, name, absent] of [
        ['powerpc', 'P_PPC', 'P_68K'], ['68k', 'P_68K', 'P_PPC']
    ] as const) {
        const f = fixture('', family);
        assert.equal(f.pass.environment.scope.kind, ScopeKind.TranslationUnit);
        assert.equal(f.pass.environment.scope.parent, undefined);
        assert.equal(f.pass.environment.outer, undefined);
        const lookup = f.pass.lookupConstant(name);
        assert.ok(lookup.kind === 'constant');
        assert.equal(lookup.symbol.name.location, undefined);
        assert.equal(lookup.symbol.name.lexicalLocation, undefined);
        assert.equal(lookup.symbol.assignmentProtected, true);
        assert.deepEqual(lookup.symbol.type, { kind: SemanticTypeKind.Fixed, precision: 15 });
        assert.deepEqual(lookup.value, { kind: SemanticConstantKind.Fixed, value: 1n });
        assert.equal(f.pass.lookupConstant(absent).kind, 'unknown');
        assert.equal(f.state.declarationIndex.lookupInScope(f.state.translationUnitScope, name)?.name, lookup.symbol.name);
        assert.equal(f.state.translationUnitScope.symbols[0], lookup.symbol);
        assert.equal(f.pass.finish(), f.state);
    }
});

test('compiler constant retains its identity at real pre-MODULE and module grammar boundaries', () => {
    // The target processor is not the family of the compiler executable.
    const f = fixture('#PRE\nP=68020; SC=2000; MODULE M; PROBLEM; #BODY\nDCL A INV FIXED INIT(P_68K); MODEND; #POST', '68k');
    const initial = f.pass.environment;
    const symbol = resolveSymbol(initial, 'P_68K');
    const seen: ScopeKind[] = [];
    const root = new Parser(f.stream, f.problems, logger, f.pass, { processDirective() {
        seen.push(f.pass.environment.scope.kind);
        assert.equal(resolveSymbol(f.pass.environment, 'P_68K'), symbol);
        assert.equal(f.pass.lookupConstant('P_PPC').kind, 'unknown');
    }}).parse();
    assert.deepEqual(seen, [ScopeKind.TranslationUnit, ScopeKind.Module, ScopeKind.TranslationUnit]);
    assert.equal(f.pass.environment, initial);
    assert.ok(f.problems.isEmpty());
    const module = root.getChildren().find(n => n.kind === AstKind.Module) as ModuleNode;
    assert.equal(f.state.scopes.get(module)?.parent, f.state.translationUnitScope);
    const semantic = new SemanticAnalyzer().analyzeWithState(root, f.pass.finish());
    assert.deepEqual(semantic.diagnostics, []);
    assert.equal(semantic.moduleConfigurations.get(module)?.processor?.name, '68020');
    const references = [...semantic.bindings].filter(([name]) => name.value === 'P_68K');
    assert.ok(references.length);
    assert.ok(references.every(([, bound]) => bound === symbol));
    const a = [...semantic.namedConstantValues].find(([s]) => s.name.value === 'A');
    assert.deepEqual(a?.[1], { kind: SemanticConstantKind.Fixed, value: 1n });
});

test('module declarations do not leak into translation-unit scope or a recovered second module', () => {
    const f = fixture('MODULE A; PROBLEM; DCL Local INV FIXED INIT(3); MODEND; #BETWEEN\nMODULE B; PROBLEM; #SECOND\nMODEND;', 'powerpc');
    const root = new Parser(f.stream, f.problems, logger, f.pass, { processDirective() {
        assert.equal(f.pass.lookupConstant('Local').kind, 'unknown');
        assert.equal(f.pass.lookupConstant('P_PPC').kind, 'constant');
    }}).parse();
    const modules = root.getChildren().filter(n => n.kind === AstKind.Module);
    const scopes = modules.map(m => f.state.scopes.get(m));
    assert.equal(scopes.length, 2);
    assert.notEqual(scopes[0], scopes[1]);
    assert.ok(scopes.every(s => s?.parent === f.state.translationUnitScope));
    assert.equal(f.pass.lookupConstant('Local').kind, 'unknown');
    const semantic = new SemanticAnalyzer().analyzeWithState(root, f.pass.finish());
    assert.ok(semantic.diagnostics.length > 0); // existing second-module diagnostic
    assert.ok([...semantic.namedConstantValues.keys()].some(s => s.name.value === 'Local'));
});

test('regular DCL conflict check respects the enclosing compiler name without inventing a declaration location', () => {
    const f = fixture('MODULE M; PROBLEM; DCL P_PPC INV FIXED INIT(9); DCL A INV FIXED INIT(P_PPC); MODEND;', 'powerpc');
    const original = resolveSymbol(f.pass.environment, 'P_PPC');
    const root = new Parser(f.stream, f.problems, logger, f.pass).parse();
    const result = new SemanticAnalyzer().analyzeWithState(root, f.pass.finish());
    const duplicates = result.diagnostics.filter(d => d.code === SemanticDiagnosticCode.DuplicateDeclaration);
    assert.equal(duplicates.length, 1);
    assert.equal(duplicates[0]?.relatedLocations, undefined);
    assert.equal([...result.namedConstantValues.keys()].filter(s => s.name.value === 'P_PPC').length, 1);
    assert.ok(original?.kind === SymbolKind.DataObject);
    assert.deepEqual(result.namedConstantValues.get(original), { kind: SemanticConstantKind.Fixed, value: 1n });
});

test('single-pass entry point and semantic graph transport preserve synthetic constant bindings', () => {
    const f = fixture('P=MPC603; SC=2000; MODULE M; PROBLEM; DCL A INV FIXED INIT(P_PPC); MODEND;', 'powerpc');
    const root = new Parser(f.stream, f.problems, logger).parse();
    const semantic = new SemanticAnalyzer().analyze(root, [], { compilerFamily: 'powerpc' });
    assert.deepEqual(semantic.diagnostics, []);
    const restored = decodeSemanticGraph(structuredClone(encodeSemanticGraph(root, semantic, [f.source]))).context;
    const builtin = [...restored.namedConstantValues.keys()].find(s => s.name.value === 'P_PPC');
    assert.ok(builtin);
    assert.equal(builtin.name.location, undefined);
    assert.equal(builtin.declarationScope, ScopeKind.TranslationUnit);
    assert.equal([...restored.bindings].find(([name]) => name.value === 'P_PPC')?.[1], builtin);
    assert.deepEqual(restored.namedConstantValues.get(builtin), { kind: SemanticConstantKind.Fixed, value: 1n });
});

test('compilations never share compiler symbols, and an unconfigured standalone state has no family constant', () => {
    const a = fixture('', 'powerpc');
    const b = fixture('', 'powerpc');
    const c = fixture('', '68k');
    assert.notEqual(a.state.translationUnitScope, b.state.translationUnitScope);
    assert.notEqual(resolveSymbol(a.pass.environment, 'P_PPC'), resolveSymbol(b.pass.environment, 'P_PPC'));
    assert.equal(c.pass.lookupConstant('P_PPC').kind, 'unknown');
    assert.equal(new EarlySemanticPass().lookupConstant('P_PPC').kind, 'unknown');
});

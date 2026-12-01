// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { AstNode } from '../../ast/astNode';
import { DefineDeclarationNode } from '../../ast/preproc/defineDeclarationNode';
import { ProblemCollection } from '../../core/problemCollection';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { Parser } from '../../parser/parser';
import { FileSource } from '../../source/fileSource';
import type { Logger } from '../../utility/logging/logger';
import { encodeSemanticGraph, decodeSemanticGraph } from '../../utility/transport/semanticGraphTransport';
import { EarlySemanticPass } from '../earlySemanticPass';
import { SemanticAnalyzer } from '../semanticAnalyzer';
import { SemanticAnalysisState } from '../semanticAnalysisState';
import type { SemanticContext } from '../semanticContext';
import { SemanticConstantKind, SemanticInitialValueKind } from '../semanticConstantValue';
import { SemanticDiagnosticCode } from '../semanticDiagnostic';
import { SemanticTypeKind } from '../semanticType';
import { ScopeKind } from '../scope';
import { SymbolKind } from '../symbolKind';
import type { DataObjectSymbol } from '../symbol';

const logger: Logger = { info() {}, warn() {}, error() {} };
function fixture(text: string, withEarly = true) {
    const source = new FileSource('file:///define-semantics.P', text);
    const problems = new ProblemCollection();
    const state = new SemanticAnalysisState({ compilerFamily: 'powerpc' });
    const early = new EarlySemanticPass(state);
    const nodes: DefineDeclarationNode[] = [];
    const root = new Parser(new LexerTokenStream(source, problems, logger), problems, logger,
        withEarly ? early : undefined, { processDirective(_syntax, _position, definition) {
            if (definition) {
                nodes.push(definition);
                if (withEarly && state.bindings.has(definition.name)) {
                    const lookup = early.lookupConstant(definition.name.value);
                    assert.equal(lookup.kind, 'constant');
                    if (lookup.kind === 'constant') assert.equal(lookup.symbol, state.bindings.get(definition.name));
                }
            }
        } }).parse();
    assert.deepEqual([...problems].map(p => p.message), []);
    const complete = () => withEarly ? new SemanticAnalyzer().analyzeWithState(root, early.finish())
        : new SemanticAnalyzer().analyze(root, [], { compilerFamily: 'powerpc' });
    return { source, root, nodes, state, early, complete };
}
function values(context: Pick<SemanticContext, 'namedConstantValues'>, name: string) {
    return [...context.namedConstantValues].filter(([s]) => s.name.value === name).map(([, v]) => v);
}
function fixed(value: bigint) { return { kind: SemanticConstantKind.Fixed, value }; }
function symbol(context: Pick<SemanticContext, 'bindings'>, node: DefineDeclarationNode): DataObjectSymbol {
    const result = context.bindings.get(node.name);
    if (!result || result.kind !== SymbolKind.DataObject) throw new Error('Missing DEFINE symbol');
    return result;
}

test('DEFINE is introduced at the semantic event before the next directive and ordinary declarations', () => {
    const f = fixture('#DEFINE Before = P_PPC+2;\nP=MPC603; SC=2000; MODULE M; PROBLEM; #DEFINE X = Before*2; DCL A INV FIXED INIT(X); #DEFINE Y = A+1; DCL Arr(1:Y) FIXED; MODEND;');
    const originals = f.nodes.map(node => symbol(f.state, node));
    assert.deepEqual(values(f.state, 'A'), [fixed(6n)]);
    assert.equal(f.early.lookupConstant('X').kind, 'unknown');
    assert.equal(f.early.lookupConstant('Before').kind, 'constant');
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    assert.deepEqual(values(result, 'Y'), [fixed(7n)]);
    assert.deepEqual(f.nodes.map(n => symbol(result, n)), originals);
    for (const [i, node] of f.nodes.entries()) {
        assert.equal(symbol(result, node), originals[i]);
        assert.equal(symbol(result, node).assignmentProtected, true);
        assert.equal(symbol(result, node).definition, node.name);
        assert.deepEqual(result.initialValues.get(originals[i]!), {
            kind: SemanticInitialValueKind.Constant, values: [result.namedConstantValues.get(originals[i]!)], elementCount: 1n
        });
    }
    const array = [...result.bindings.values()].find(s => s.name.value === 'Arr');
    if (!array || array.kind !== SymbolKind.DataObject || array.type.kind !== SemanticTypeKind.Array) {
        throw new Error('Missing dimensioned object');
    }
    assert.deepEqual(array.type.dimensions, [{ lowerBound: 1n, upperBound: 7n }]);
    assert.equal(originals[0]!.declarationScope, ScopeKind.TranslationUnit);
    assert.equal(originals[1]!.declarationScope, ScopeKind.Module);
});

test('H03: later outer DEFINE cannot invalidate earlier local DCL (both semantic entry points)', () => {
    for (const withEarly of [true, false]) {
        const f = fixture('P=MPC603; SC=2000; MODULE M; PROBLEM; P: PROC; DCL PcVal INV FIXED INIT(3); #DEFINE Local = PcVal; RETURN; END; #DEFINE PcVal = 9; #DEFINE Outer = PcVal; MODEND;', withEarly);
        const result = f.complete();
        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(values(result, 'PcVal'), [fixed(3n), fixed(9n)]);
        assert.deepEqual(values(result, 'Local'), [fixed(3n)]);
        assert.deepEqual(values(result, 'Outer'), [fixed(9n)]);
    }
});

test('earlier outer constants conflict with local DEFINE or DCL and retain original values', () => {
    const f = fixture('#DEFINE X = 3; P=MPC603; SC=2000; MODULE M; PROBLEM; DCL A INV FIXED INIT(5); P: PROC; #DEFINE A = 99; DCL X INV FIXED INIT(99); #DEFINE B = X+A; RETURN; END; MODEND;');
    const result = f.complete();
    assert.deepEqual(result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.DuplicateDeclaration, SemanticDiagnosticCode.DuplicateDeclaration]);
    assert.deepEqual(values(result, 'X'), [fixed(3n)]);
    assert.deepEqual(values(result, 'A'), [fixed(5n)]);
    assert.deepEqual(values(result, 'B'), [fixed(8n)]);
});

test('same-scope duplicate DEFINE, DCL, TYPE and predefined names preserve the first declaration', () => {
    const f = fixture('#DEFINE P_PPC = 99; P=MPC603; SC=2000; MODULE M; PROBLEM; TYPE T FIXED; DCL V FIXED; #DEFINE T = 1; #DEFINE V = 2; #DEFINE A = 3; #DEFINE A = 4; DCL A FIXED; #DEFINE B = A; MODEND;');
    const result = f.complete();
    assert.deepEqual(result.diagnostics.map(d => d.code), Array(5).fill(SemanticDiagnosticCode.DuplicateDeclaration));
    assert.deepEqual(values(result, 'A'), [fixed(3n)]);
    assert.deepEqual(values(result, 'B'), [fixed(3n)]);
    assert.deepEqual(values(result, 'P_PPC'), [fixed(1n)]);
});

test('failed DEFINE is recorded and never repaired by later declarations or evaluated twice', () => {
    const f = fixture('#DEFINE Bad = Later; #DEFINE Later = 7; #DEFINE Bad2 = Bad; #DEFINE Overflow = 2147483647+1;');
    const before = [...f.state.diagnostics];
    assert.deepEqual(before.map(d => d.code), [SemanticDiagnosticCode.UnknownIdentifier, SemanticDiagnosticCode.UnknownIdentifier, SemanticDiagnosticCode.CompilerConstantOutOfRange]);
    assert.equal(f.early.lookupConstant('Bad').kind, 'unknown');
    assert.equal(f.early.lookupConstant('Later').kind, 'constant');
    const result = f.complete();
    assert.deepEqual(result.diagnostics, before);
    assert.deepEqual(values(result, 'Bad'), []);
    assert.deepEqual(values(result, 'Overflow'), []);
    assert.deepEqual(values(result, 'Later'), [fixed(7n)]);
});

test('indexed but unavailable operands are distinguished from unknown names, with no late re-evaluation', () => {
    const f = fixture('P=MPC603; SC=2000; MODULE M; PROBLEM; DCL V FIXED; DCL Pending INV FIXED INIT(V); #DEFINE A = V; #DEFINE B = Pending; #DEFINE C = Missing; MODEND;');
    assert.deepEqual(f.state.diagnostics.map(d => d.code), [SemanticDiagnosticCode.ExpectedNamedFixedConstant,
        SemanticDiagnosticCode.CompilerConstantUnavailable, SemanticDiagnosticCode.UnknownIdentifier]);
    const result = f.complete();
    assert.deepEqual(values(result, 'A'), []);
    assert.deepEqual(values(result, 'B'), []);
    assert.equal(result.diagnostics.filter(d => d.code === SemanticDiagnosticCode.CompilerConstantUnavailable).length, 1);
});

test('a prior SPC reservation is not displaced by DEFINE in either semantic entry point', () => {
    for (const withEarly of [true, false]) {
        const f = fixture('P=MPC603; SC=2000; MODULE M; PROBLEM; SPC V FIXED GLOBAL; #DEFINE V = 3; MODEND;', withEarly);
        const result = f.complete();
        assert.equal(result.diagnostics.filter(d => d.code === SemanticDiagnosticCode.DuplicateDeclaration).length, 1);
        assert.equal(result.diagnostics.find(d => d.code === SemanticDiagnosticCode.DuplicateDeclaration)?.location.span.start, f.nodes[0]!.name.location!.span.start);
        assert.deepEqual(values(result, 'V'), []);
    }
});

test('DEFINE symbol, expression bindings, precision and scope survive semantic graph transport', () => {
    const f = fixture('#DEFINE Before = 40000; #DEFINE Result = Before+1;');
    const result = f.complete();
    const restored = decodeSemanticGraph(structuredClone(encodeSemanticGraph(f.root, result, [f.source])));
    const nodes = restored.ast.root.getChildren().filter((node: AstNode): node is DefineDeclarationNode => node instanceof DefineDeclarationNode);
    const first = symbol(restored.context, nodes[0]!);
    assert.deepEqual(first.type, { kind: SemanticTypeKind.Fixed, precision: 31 });
    assert.equal(first.declarationScope, ScopeKind.TranslationUnit);
    assert.deepEqual(restored.context.namedConstantValues.get(first), fixed(40000n));
    const operand = nodes[1]!.expression.left.firstTerm.firstFactor.operand;
    if (operand.kind !== 'identifier') throw new Error('Missing operand');
    assert.equal(restored.context.bindings.get(operand.identifier), first);
});

test('FOR and block scope preserve earlier local names when DEFINE appears later in the module', () => {
    for (const withEarly of [true, false]) {
        const f = fixture('P=MPC603; SC=2000; MODULE M; PROBLEM; P: PROC; FOR I FROM 1 TO 2 REPEAT #DEFINE Local = 7; END; BEGIN #DEFINE Local = 8; END; RETURN; END; #DEFINE I = 9; #DEFINE Local = 10; MODEND;', withEarly);
        const result = f.complete();
        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(values(result, 'Local'), [fixed(7n), fixed(8n), fixed(10n)]);
        assert.deepEqual(values(result, 'I'), [fixed(9n)]);
        assert.deepEqual(f.nodes.map(node => symbol(result, node).declarationScope),
            [ScopeKind.Repetition, ScopeKind.Block, ScopeKind.Module, ScopeKind.Module]);
    }
});

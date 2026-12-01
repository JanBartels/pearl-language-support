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
import { SemanticAnalysisState } from '../semanticAnalysisState';
import { SemanticConstantKind } from '../semanticConstantValue';
import { SemanticDiagnosticCode } from '../semanticDiagnostic';
import { SemanticTypeKind } from '../semanticType';
import type { EvaluatedCompilerConstant } from '../compilerConstantExpressionEvaluator';

const logger: Logger = { info() {}, warn() {}, error() {} };
function fixed(value: bigint, precision = 15): EvaluatedCompilerConstant {
    return { value: { kind: SemanticConstantKind.Fixed, value }, type: { kind: SemanticTypeKind.Fixed, precision } };
}
function fixture(text: string) {
    const source = new FileSource('file:///compiler-expression.P', text);
    const problems = new ProblemCollection();
    const state = new SemanticAnalysisState({ compilerFamily: 'powerpc' });
    class EvaluatorOnlyPass extends EarlySemanticPass {
        override processNode(node: AstNode) {
            return node instanceof DefineDeclarationNode ? [] : super.processNode(node);
        }
    }
    const early = new EvaluatorOnlyPass(state);
    const results: (EvaluatedCompilerConstant | undefined)[] = [];
    const nodes: DefineDeclarationNode[] = [];
    const root = new Parser(new LexerTokenStream(source, problems, logger), problems, logger, early, {
        processDirective(_directive, _position, definition) {
            if (!definition) throw new Error('Missing DEFINE node');
            nodes.push(definition);
            results.push(state.evaluateCompilerConstantExpression(definition.expression, early.environment, definition.keyword));
        }
    }).parse();
    assert.deepEqual([...problems].map(p => p.message), []);
    early.finish();
    return { source, state, root, nodes, results };
}

test('compiler arithmetic uses the shared FIXED evaluator and value map', () => {
    const f = fixture('#DEFINE A = (2 + 3) * -4 + 1;');
    assert.deepEqual(f.results, [fixed(-19n)]);
    const expression = f.nodes[0]!.expression;
    assert.deepEqual(f.state.constantFixedValues.get(expression), fixed(-19n).value);
    assert.deepEqual(f.state.constantFixedExpressionValues.get(expression.left), fixed(-19n).value);
    assert.deepEqual(f.state.diagnostics, []);
});

test('all three compiler comparison operators produce FIXED 0 or 1', () => {
    const f = fixture(['2+3 > 2*2', '-1 > 0', '40000(31) == 40000', '1 == 2', '1 \\= 2', '0 \\= 0']
        .map((e, i) => `#DEFINE X${i} = ${e};`).join('\n'));
    assert.deepEqual(f.results, [1n, 0n, 1n, 0n, 1n, 0n].map(n => fixed(n)));
    assert.deepEqual(f.state.diagnostics, []);
    assert.deepEqual(f.state.constantFixedValues.get(f.nodes[2]!.expression.right!), fixed(40000n, 31).value);
});

test('compiler result precision is selected from the signed final value', () => {
    const f = fixture(['-32769', '-32768', '32767', '32768', '-2147483648', '2147483647', '1(31)', '40000-40000']
        .map((e, i) => `#DEFINE X${i} = ${e};`).join('\n'));
    assert.deepEqual(f.results, [fixed(-32769n, 31), fixed(-32768n), fixed(32767n), fixed(32768n, 31),
        fixed(-2147483648n, 31), fixed(2147483647n, 31), fixed(1n), fixed(0n)]);
    assert.deepEqual(f.state.diagnostics, []);
});

test('compiler constant overflow rejects the final value without fabricating a result', () => {
    const f = fixture('#DEFINE A = 2147483647+1;\n#DEFINE B = -2147483648-1;\n#DEFINE C = 2147483647*2147483647-2147483647*2147483647;');
    assert.deepEqual(f.results, [undefined, undefined, fixed(0n)]);
    assert.deepEqual(f.state.diagnostics.map(d => d.code), [SemanticDiagnosticCode.CompilerConstantOutOfRange, SemanticDiagnosticCode.CompilerConstantOutOfRange]);
    assert.match(f.state.diagnostics[0]!.message, /2147483648/);
    assert.deepEqual(f.state.diagnostics[0]!.location, f.nodes[0]!.keyword.location);
    assert.ok(!f.state.constantFixedValues.has(f.nodes[0]!.expression));
    assert.ok(!f.state.constantFixedValues.has(f.nodes[1]!.expression));
});

test('compiler expressions bind existing constants in the supplied environment without introducing DEFINE symbols', () => {
    const f = fixture('#DEFINE Before = P_PPC;\nMODULE M; PROBLEM; DCL A INV FIXED INIT(3); #DEFINE X = A+P_PPC; MODEND;');
    assert.deepEqual(f.results, [fixed(1n), fixed(4n)]);
    const builtin = [...f.state.namedConstantValues.keys()].find(s => s.name.value === 'P_PPC');
    const a = [...f.state.namedConstantValues.keys()].find(s => s.name.value === 'A');
    if (!builtin || !a) throw new Error('Missing constants');
    assert.deepEqual([...f.state.bindings].filter(([name]) => name.value === 'P_PPC').map(([, symbol]) => symbol), [builtin, builtin]);
    assert.equal([...f.state.bindings].find(([name]) => name.value === 'A' && name !== a.name)?.[1], a);
    assert.ok(f.nodes.every(n => !f.state.bindings.has(n.name)));
    assert.equal(f.state.namedConstantValues.size, 2);
    assert.deepEqual(f.state.diagnostics, []);
});

test('unknown and non-FIXED operands keep precise diagnostics with no duplicate fallback or false comparison result', () => {
    const f = fixture('MODULE M; PROBLEM; DCL C INV CHAR(1) INIT(\'A\'); P: PROC(V FIXED); #DEFINE X = Missing; #DEFINE Y = 1 == V; #DEFINE Z = C > 0; END; MODEND;');
    assert.deepEqual(f.results, [undefined, undefined, undefined]);
    assert.deepEqual(f.state.diagnostics.map(d => d.code), [SemanticDiagnosticCode.UnknownIdentifier,
        SemanticDiagnosticCode.ExpectedNamedFixedConstant, SemanticDiagnosticCode.ExpectedNamedFixedConstant]);
    assert.ok(f.nodes.every(n => !f.state.constantFixedValues.has(n.expression)));
});

test('compiler expression values and operand bindings survive the existing semantic graph transport', () => {
    const f = fixture('#DEFINE A = P_PPC == 1;');
    const restored = decodeSemanticGraph(structuredClone(encodeSemanticGraph(f.root, f.state.createContext(), [f.source])));
    function find(node: AstNode): DefineDeclarationNode | undefined {
        if (node instanceof DefineDeclarationNode) return node;
        for (const child of node.getChildren()) { const hit = find(child); if (hit) return hit; }
        return undefined;
    }
    const node = find(restored.ast.root);
    if (!node) throw new Error('Missing restored DEFINE');
    assert.deepEqual(restored.context.constantFixedValues.get(node.expression), fixed(1n).value);
    const operand = node.expression.left.firstTerm.firstFactor.operand;
    if (operand.kind !== 'identifier') throw new Error('Missing operand identifier');
    const builtin = [...restored.context.namedConstantValues.keys()].find(s => s.name.value === 'P_PPC');
    assert.ok(builtin);
    assert.equal(restored.context.bindings.get(operand.identifier), builtin);
});

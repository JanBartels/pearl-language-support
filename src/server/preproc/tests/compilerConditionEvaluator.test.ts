// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { Parser } from '../../parser/parser';
import { CompilerConditionParser, type CompilerConditionSyntax } from '../../parser/preproc/compilerConditionParser';
import type { CompilerDirectiveSyntax } from '../../parser/parserCompilerDirectives';
import { FileSource } from '../../source/fileSource';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { SemanticAnalysisState } from '../../semantic/semanticAnalysisState';
import { SemanticAnalyzer } from '../../semantic/semanticAnalyzer';
import { SemanticDiagnosticCode } from '../../semantic/semanticDiagnostic';
import { SemanticConstantKind } from '../../semantic/semanticConstantValue';
import { encodeSemanticGraph, decodeSemanticGraph } from '../../utility/transport/semanticGraphTransport';
import type { Logger } from '../../utility/logging/logger';
import { CompilerConditionEvaluator, type CompilerConditionResult } from '../compilerConditionEvaluator';

const logger: Logger = { info() {}, warn() {}, error() {} };
const evaluated = (active: boolean): CompilerConditionResult => ({ kind: 'evaluated', active });
const error: CompilerConditionResult = { kind: 'error', active: true };
function fixture(text: string, family: 'powerpc' | '68k' = 'powerpc', onCondition?: (lexical: ProblemCollection) => void) {
    const source = new FileSource('file:///compiler-condition.P', text);
    const problems = new ProblemCollection();
    const lexical = new ProblemCollection();
    const state = new SemanticAnalysisState({ compilerFamily: family });
    const early = new EarlySemanticPass(state);
    const evaluator = new CompilerConditionEvaluator(early);
    const frames: CompilerDirectiveSyntax[] = [];
    const conditions: (CompilerConditionSyntax | undefined)[] = [];
    const results: CompilerConditionResult[] = [];
    const root = new Parser(new LexerTokenStream(source, lexical, logger), problems, logger, early, {
        processDirective(frame) {
            if (!['#IF', '#IFDEF', '#IFUDEF'].includes(frame.keyword.value)) return;
            frames.push(frame);
            const condition = new CompilerConditionParser(frame, problems, logger).parseCondition();
            conditions.push(condition);
            results.push(evaluator.evaluate(condition));
            onCondition?.(lexical);
        }
    }).parse();
    const complete = () => new SemanticAnalyzer().analyzeWithState(root, early.finish());
    return { source, problems, lexical, state, root, frames, conditions, results, complete };
}
function assertClean(f: ReturnType<typeof fixture>): void {
    assert.deepEqual([...f.lexical, ...f.problems].map(p => p.message), []);
    assert.deepEqual(f.state.diagnostics, []);
}

test('compiler IF uses the shared arithmetic and comparisons; any nonzero value is true', () => {
    const expressions = ['0', '1', '-1', '2*3-6', '1 > 0', '0 > 1', '3 == 3', '3 \\= 3', '1 \\= 2'];
    const f = fixture(expressions.map(e => `#IF ${e};`).join('\n'));
    assertClean(f);
    assert.deepEqual(f.results, [false,true,true,false,true,false,true,false,true].map(evaluated));
    for (const [i, syntax] of f.conditions.entries()) {
        assert.ok(syntax?.kind === 'if');
        assert.equal(syntax.keyword, f.frames[i]!.keyword);
        assert.ok(f.state.constantFixedValues.has(syntax.expression));
        assert.equal(syntax.expression.parent, undefined);
    }
});

test('IFDEF and IFUDEF use the compiler family and source-order named constant existence', () => {
    for (const family of ['powerpc','68k'] as const) {
        const f = fixture('#IFDEF P_PPC; #IFUDEF P_68K; #IFDEF Later; #DEFINE Later = 0; #IFDEF Later; #IFUDEF Later; #IF Later;', family);
        assertClean(f);
        assert.deepEqual(f.results, [family === 'powerpc',family === 'powerpc',false,true,false,false].map(evaluated));
        const later = [...f.state.namedConstantValues.keys()].find(s => s.name.value === 'Later');
        const exists = f.conditions[3]!;
        assert.ok(exists.kind === 'ifdef' && later);
        assert.equal(f.state.bindings.get(exists.identifier), later);
        const missing = f.conditions[2]!;
        assert.ok(missing.kind === 'ifdef');
        assert.ok(!f.state.bindings.has(missing.identifier));
    }
});

test('existence conditions recognize non-FIXED named constants but not variables, arrays, TYPE, FLOAT or CHAR(2)', () => {
    const f = fixture(`P=MPC603; SC=2000; MODULE M; PROBLEM;
TYPE Alias FIXED;
DCL N INV Alias INIT(3), B INV BIT(1) INIT('1'B1), C INV CHAR(1) INIT('A'), T INV CLOCK INIT(1:02:03), D INV DURATION INIT(1 SEC);
DCL F INV FLOAT INIT(1.0), S INV CHAR(2) INIT('AB'), V FIXED, Arr(2) INV FIXED INIT(1,2);
${['N','B','C','T','D','F','S','V','Arr','Alias','Missing'].map(n => `#IFDEF ${n};`).join('\n')}
#IFUDEF V; MODEND;`);
    assertClean(f);
    assert.deepEqual(f.results, [true,true,true,true,true,false,false,false,false,false,false,true].map(evaluated));
});

test('H03 conditions observe local scope, then disappearance, then later outer DEFINE', () => {
    const f = fixture(`P=MPC603; SC=2000; MODULE M; PROBLEM;
P: PROC; DCL PcVal INV FIXED INIT(3);
#IF PcVal == 3;
RETURN; END;
#IFDEF PcVal;
#IFUDEF PcVal;
#DEFINE PcVal = 9;
#IF PcVal == 9;
MODEND;`);
    assertClean(f);
    assert.deepEqual(f.results, [true,false,true,true].map(evaluated));
    const before = [...f.state.constantFixedValues];
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    for (const [node, value] of before) assert.deepEqual(result.constantFixedValues.get(node), value);
});

test('unknown, nonconstant and deferred arithmetic operands and deferred existence yield error recovery', () => {
    const f = fixture(`P=MPC603; SC=2000; MODULE M; PROBLEM;
DCL V FIXED; DCL Pending INV FIXED INIT(V); DCL C INV CHAR(1) INIT('A');
#IF Missing;
#IF V;
#IF Pending;
#IF C;
#IFDEF Pending;
#IFUDEF Pending;
#IF 2147483647+1;
#IFDEF V;
#IFUDEF Missing;
MODEND;`);
    assert.ok(f.problems.isEmpty());
    assert.deepEqual(f.results, [...Array(7).fill(error), evaluated(false), evaluated(true)]);
    assert.deepEqual(f.state.diagnostics.map(d => d.code), [SemanticDiagnosticCode.UnknownIdentifier,
        SemanticDiagnosticCode.ExpectedNamedFixedConstant, SemanticDiagnosticCode.CompilerConstantUnavailable,
        SemanticDiagnosticCode.ExpectedNamedFixedConstant, SemanticDiagnosticCode.CompilerConstantUnavailable,
        SemanticDiagnosticCode.CompilerConstantUnavailable, SemanticDiagnosticCode.CompilerConstantOutOfRange]);
    for (const condition of f.conditions.slice(0,7)) {
        if (condition?.kind === 'if') assert.ok(!f.state.constantFixedValues.has(condition.expression));
    }
});

test('malformed condition frames report syntax errors and never consume the next directive', () => {
    for (const bad of ['#IF;', '#IF 1/2;', '#IF (1 > 0);', '#IF 1 > 0 == 1;', '#IFDEF;', '#IFDEF 1;', '#IFDEF A B;', '#IFUDEF DCL;', '#IF 1']) {
        const sep = bad === '#IF 1' ? ' ' : '\n';
        const f = fixture(`${bad}${sep}#IF 0;`);
        assert.ok(!f.problems.isEmpty(), bad);
        assert.deepEqual(f.results, [error,evaluated(false)], bad);
        assert.equal(f.conditions[0], undefined);
        assert.deepEqual(f.state.diagnostics, []);
    }
});

test('condition evaluation runs after preceding semantic event and before following lexer work', () => {
    for (const delimiter of [';', '\r\n']) {
        let count = 0;
        const f = fixture(`MODULE M; PROBLEM; DCL A INV FIXED INIT(3); #IF A > 2${delimiter}@ MODEND;`, 'powerpc', lexical => {
            ++count;
            assert.ok(lexical.isEmpty());
        });
        assert.equal(count,1);
        assert.deepEqual(f.results,[evaluated(true)]);
        assert.equal(f.lexical.size(),1);
        assert.equal(f.frames[0]!.termination, delimiter === ';' ? 'semicolon' : 'newline');
    }
});

test('condition operand bindings and values survive semantic graph transport without entering the effective AST', () => {
    const f = fixture('#DEFINE A = 7; #IF A > 2; #IFDEF A;');
    assertClean(f);
    const completed = f.complete();
    assert.equal(f.root.getChildren().length, 1);
    const restored = decodeSemanticGraph(structuredClone(encodeSemanticGraph(f.root, completed, [f.source])));
    assert.equal(restored.ast.root.getChildren().length, 1);
    const symbol = [...restored.context.namedConstantValues.keys()].find(s => s.name.value === 'A');
    assert.ok(symbol);
    const refs = [...restored.context.bindings].filter(([v,s]) => v.value === 'A' && s === symbol && v !== symbol.name);
    assert.equal(refs.length, 2);
    assert.ok([...restored.context.constantFixedValues.values()].some(v => v.kind === SemanticConstantKind.Fixed && v.value === 1n));
});

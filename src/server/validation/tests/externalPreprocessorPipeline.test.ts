// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { FileSource } from '../../source/fileSource';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { Parser } from '../../parser/parser';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { SemanticAnalyzer } from '../../semantic/semanticAnalyzer';
import { SemanticConstantKind } from '../../semantic/semanticConstantValue';
import { collectBlockComments } from '../analysis';
import { ProblemCollection } from '../../core/problemCollection';
import { Preprocessor } from '../../preproc/preprocessor';
import { PreprocessorContext } from '../../preproc/preprocessorContext';
import { MacroTable } from '../../preproc/macroTable';
import { ConditionalStack } from '../../preproc/conditionalStack';
import { PreprocessorConditionalBlockStack } from '../../preproc/preprocessorConditionalBlockStack';
import { PreprocessorConditionalBlockCollection } from '../../preproc/preprocessorConditionalBlockCollection';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import type { Logger } from '../../utility/logging/logger';
import type { MacroReference } from '../../preproc/macroReference';

const logger: Logger = { info() {}, warn() {}, error() {} };

function run(withDeclarations: boolean) {
    const source = new FileSource('file:///RecursiveMacros.P', `P=MPC603;
SC=2000;
MODULE Macro;
PROBLEM;
${withDeclarations ? '#define DEKLARATIONEN\n' : ''}
#ifdef DEKLARATIONEN
#define VAR "DCL"
#define WertIst " "
#define WertEnde " "
#else
#define VAR "SPC"
#define WertIst "/*"
#define WertEnde "*/"
#endif
#define Count "40"
#define Boundary "WertIst 0:Count WertEnde"
VAR Var( Boundary ) FIXED;
MODEND;
`);
    const problems = new ProblemCollection();
    const registry = { resolveInclude: () => null, addInclude: () => {} } as unknown as DocumentRegistry;
    const context = new PreprocessorContext(
        registry, new MacroTable(), new ConditionalStack(),
        new PreprocessorConditionalBlockStack()
    );
    const references: MacroReference[] = [];
    const expanded = Preprocessor.createExpanded(
        new Lexer(source, problems, logger).tokenize(), source, context,
        problems, references, new PreprocessorConditionalBlockCollection(), logger
    );
    const lexicalProblems = new ProblemCollection();
    const stream = new LexerTokenStream(expanded.source, lexicalProblems, logger);
    new Parser(stream, problems, logger).parse();
    problems.addAll(lexicalProblems);
    return { expanded, problems };
}

test('external macro comments survive compiler lexing in specification mode', () => {
    const { expanded, problems } = run(false);
    assert.match(expanded.source.text, /SPC\s+Var\(\s*\/\*\s*0:40\s*\*\/\s*\)\s+FIXED;/);
    assert.ok(![...problems].some(p => p.message === 'Unterminated block comment.'));
    assert.ok(![...problems].some(p => p.message === "Expected 'MODEND'."));
    assert.equal(expanded.macroReferences.length >= 5, true);
});

test('external macro declaration mode survives compiler lexing', () => {
    const { expanded, problems } = run(true);
    assert.match(expanded.source.text, /DCL\s+Var\(\s*0:40\s*\)\s+FIXED;/);
    assert.ok(![...problems].some(p => p.message === 'Unterminated block comment.'));
});


test('expanded include constants are committed in source order before subsequent declarations', () => {
    const source = new FileSource('file:///root.P', `P=MPC603; SC=2000;
MODULE M; PROBLEM;
#define Number "3"
#include "defs.inc"
#ifdef Missing
DCL Hidden INV FIXED INIT(9);
#endif
DCL B INV FIXED INIT(A + 1);
MODEND;
`);
    const problems = new ProblemCollection();
    const registry = {
        resolveInclude: (_parent: string, path: string) => path === 'defs.inc'
            ? { uri: 'file:///defs.inc', getText: () => 'DCL A INV FIXED INIT(Number);\n' }
            : null,
        addInclude: () => {}
    } as unknown as DocumentRegistry;
    const context = new PreprocessorContext(registry, new MacroTable(), new ConditionalStack(),
        new PreprocessorConditionalBlockStack());
    const expanded = Preprocessor.createExpanded(new Lexer(source, problems, logger).tokenize(), source,
        context, problems, [], new PreprocessorConditionalBlockCollection(), logger);
    const lexicalProblems = new ProblemCollection();
    const stream = new LexerTokenStream(expanded.source, lexicalProblems, logger);
    const early = new EarlySemanticPass();
    const root = new Parser(stream, problems, logger, early).parse();
    problems.addAll(lexicalProblems);
    assert.deepEqual(problems.toArray(), []);
    const values = [...early.state.namedConstantValues];
    assert.deepEqual(values.map(([symbol, value]) => [symbol.name.value, value]), [
        ['A', { kind: SemanticConstantKind.Fixed, value: 3n }],
        ['B', { kind: SemanticConstantKind.Fixed, value: 4n }]
    ]);
    assert.equal(values[0]![0].name.location?.source.uri, 'file:///defs.inc');
    const semantic = new SemanticAnalyzer().analyzeWithState(root, early.finish(), collectBlockComments(stream.comments));
    assert.deepEqual(semantic.diagnostics, []);
    for (const [symbol, value] of values) assert.equal(semantic.namedConstantValues.get(symbol), value);
});

test('DEFINE shadowing checks use expanded lexical order across external includes', () => {
    const source = new FileSource('file:///root.P', `P=MPC603; SC=2000;
MODULE M; PROBLEM;
P1: PROC;
    DCL PcVal INV FIXED INIT(3);
    #DEFINE Local = PcVal;
    RETURN;
END;
#define Number "9"
#include "defs.inc"
#DEFINE Outer = PcVal;
MODEND;
`);
    const problems = new ProblemCollection();
    const registry = {
        resolveInclude: (_parent: string, path: string) => path === 'defs.inc'
            ? { uri: 'file:///defs.inc', getText: () => '#DEFINE PcVal = Number;\n' }
            : null,
        addInclude: () => {}
    } as unknown as DocumentRegistry;
    const context = new PreprocessorContext(registry, new MacroTable(), new ConditionalStack(),
        new PreprocessorConditionalBlockStack());
    const expanded = Preprocessor.createExpanded(new Lexer(source, problems, logger).tokenize(), source,
        context, problems, [], new PreprocessorConditionalBlockCollection(), logger);
    const lexicalProblems = new ProblemCollection();
    const stream = new LexerTokenStream(expanded.source, lexicalProblems, logger);
    const early = new EarlySemanticPass();
    const root = new Parser(stream, problems, logger, early).parse();
    problems.addAll(lexicalProblems);
    assert.deepEqual(problems.toArray(), []);
    const result = new SemanticAnalyzer().analyzeWithState(root, early.finish(), collectBlockComments(stream.comments));
    assert.deepEqual(result.diagnostics, []);
    const names = [...result.namedConstantValues];
    assert.deepEqual(names.map(([s, v]) => [s.name.value, v]), [
        ['PcVal', { kind: SemanticConstantKind.Fixed, value: 3n }],
        ['Local', { kind: SemanticConstantKind.Fixed, value: 3n }],
        ['PcVal', { kind: SemanticConstantKind.Fixed, value: 9n }],
        ['Outer', { kind: SemanticConstantKind.Fixed, value: 9n }]
    ]);
    assert.equal(names[2]![0].name.location?.source.uri, 'file:///defs.inc');
    assert.equal(names[2]![0].name.lexicalLocation?.source, names[0]![0].name.lexicalLocation?.source);
    assert.ok(names[2]![0].name.lexicalLocation!.span.start > names[0]![0].name.lexicalLocation!.span.start);
});

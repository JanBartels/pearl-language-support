// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { AstNode } from '../../ast/astNode';
import { AstDumper } from '../../ast/astDumper';
import { StructTypeNode } from '../../ast/problem/types/structTypeNode';
import { ProblemCollection } from '../../core/problemCollection';
import { FoldingRegionCollection } from '../../folding/foldingRegionCollection';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { ArrayTokenStream } from '../../lexer/arrayTokenStream';
import { TokenKind } from '../../lexer/token';
import { FileSource } from '../../source/fileSource';
import { defaultSettings } from '../../settings/pearlSettings';
import { SemanticAnalyzer } from '../../semantic/semanticAnalyzer';
import { SemanticDiagnosticSeverity } from '../../semantic/semanticDiagnostic';
import { SemanticTypeKind } from '../../semantic/semanticType';
import { encodeAstGraph, decodeAstGraph } from '../../utility/transport/astGraphTransport';
import { preprocessCompilerInput, runCompilerFirstPass } from '../../validation/compilerFirstPass';
import { Parser } from '../parser';
import { ParserContext } from '../parserContext';
import { LookaheadTokenStream } from '../lookaheadTokenStream';
import { AssignmentParser } from '../problem/statements/assignmentParser';
import { CallStatementParser } from '../problem/statements/callStatementParser';
import { StatementExpressionParser } from '../problem/expressions/statementExpressionParser';

const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///replacement-brackets.P';
function fixture(text: string) {
    const source = new FileSource(uri, text);
    const problems = new ProblemCollection();
    const stream = new LookaheadTokenStream(new LexerTokenStream(source, problems, logger));
    return { source, problems, stream, context: new ParserContext(stream, problems, logger) };
}
function direct(text: string, lazy: boolean) {
    const source = new FileSource(uri, text);
    const problems = new ProblemCollection();
    const stream = lazy ? new LexerTokenStream(source, problems, logger)
        : new ArrayTokenStream(new Lexer(source, problems, logger).tokenize(), source);
    const ast = new Parser(stream, problems, logger).parse();
    return { source, problems, ast, semantic: new SemanticAnalyzer().analyze(ast) };
}
function structs(root: AstNode): StructTypeNode[] {
    return [...(root instanceof StructTypeNode ? [root] : []), ...root.getChildren().flatMap(structs)];
}

test('replacement brackets are single two-character operator tokens in both lexer phases', () => {
    const text = "(/ /) [ ] ( / / ) '(/ /)' /* (/ /) */";
    const source = new FileSource(uri, text);
    for (const phase of ['external', 'compiler'] as const) {
        const problems = new ProblemCollection();
        const tokens = new Lexer(source, problems, logger, phase).tokenize();
        const operators = tokens.filter(t => t.kind === TokenKind.Operator);
        assert.deepEqual(operators.map(t => source.getText(t.location.span)), ['(/', '/)', '[', ']', '(', '/', '/', ')']);
        assert.deepEqual(operators.slice(0, 2).map(t => t.location.span), [{start: 0, end: 2}, {start: 3, end: 5}]);
        assert.equal(tokens.filter(t => t.kind === TokenKind.StringLiteral).length, 1);
        assert.equal(tokens.filter(t => t.kind === TokenKind.Comment).length, 1);
        assert.equal(problems.size(), 0);
    }
});

test('a block comment directly after an opening parenthesis takes precedence over the replacement symbol', () => {
    const source = new FileSource(uri, 'PROC(/* Name */ FIXED) STRUCT(/ /* Field */ A FIXED /)');
    for (const phase of ['external', 'compiler'] as const) {
        const problems = new ProblemCollection();
        const tokens = new Lexer(source, problems, logger, phase).tokenize();
        assert.deepEqual(tokens.filter(t => t.kind === TokenKind.Operator).map(t => source.getText(t.location.span)),
            ['(', ')', '(/', '/)']);
        assert.deepEqual(tokens.filter(t => t.kind === TokenKind.Comment).map(t => source.getText(t.location.span)),
            ['/* Name */', '/* Field */']);
        assert.equal(problems.size(), 0);
    }
});

test('HTTP-server structure spelling and nested mixed brackets have the same AST and semantics', () => {
    const text = `MODULE M; PROBLEM;
        TYPE TCP_STAT STRUCT[Value FIXED];
        TYPE TCP_SOCKET STRUCT (/ STATUS REF TCP_STAT /);
        DCL Store STRUCT(/ Nested STRUCT[Amount FIXED /), Flag BIT(1) ];
        DCL VoidPtr REF INV STRUCT(/ /);
        DCL Socket TCP_SOCKET;
        MODEND;`;
    const canonical = text.replaceAll('(/', '[').replaceAll('/)', ']');
    for (const lazy of [false, true]) {
        const actual = direct(text, lazy);
        const expected = direct(canonical, lazy);
        assert.deepEqual(actual.problems.toArray(), []);
        assert.deepEqual(actual.semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
        assert.equal(AstDumper.dump(actual.ast), AstDumper.dump(expected.ast));
        const generic = [...actual.semantic.bindings.values()].find(s => s.name.value === 'VoidPtr');
        assert.ok(generic && 'type' in generic);
        assert.deepEqual(generic.type, {kind: SemanticTypeKind.VoidReference, targetInvariant: true});
    }
});

test('STRUCT closing replacement symbol retains its spelling, physical span, folding and transport', () => {
    const text = 'MODULE M; PROBLEM;\nTYPE T STRUCT (/\n Value FIXED\n/);\nMODEND;';
    const result = direct(text, true);
    assert.equal(result.problems.size(), 0);
    const verify = (node: StructTypeNode) => {
        const close = node.closingBracket!;
        assert.equal(close.value, '/)');
        const source = close.location!.source;
        assert.equal(source.getText(close.location!.span), '/)');
        assert.deepEqual(close.location!.span, {start: text.indexOf('/)'), end: text.indexOf('/)') + 2});
        const regions = new FoldingRegionCollection();
        node.addFoldingRegionsTo(source, regions);
        assert.equal(regions.size(), 1);
        assert.equal(regions.toArray()[0]!.location.span.end, text.indexOf('/)') + 2);
    };
    verify(structs(result.ast)[0]!);
    verify(structs(decodeAstGraph(encodeAstGraph(result.ast)).root)[0]!);
});

test('replacement symbols survive the external expansion and compiler first pass including macro text', () => {
    const text = '#define Open "(/"\n#define Close "/)"\nMODULE M; PROBLEM;\nTYPE T STRUCT Open Value FIXED Close;\nDCL R REF STRUCT(/ /);\nMODEND;';
    const source = new FileSource(uri, text);
    const problems = new ProblemCollection();
    const resolver = { resolveInclude() { throw new Error('Unexpected include'); } };
    const input = preprocessCompilerInput(source, defaultSettings, resolver, problems, logger);
    assert.equal(problems.size(), 0);
    assert.ok(input.expanded.source.text.includes('STRUCT (/ Value FIXED /)'));
    assert.ok(input.expanded.source.text.includes('STRUCT(/ /)'));
    const pass = runCompilerFirstPass(input, defaultSettings, resolver, logger);
    assert.equal(pass.lexicalProblems.size(), 0);
    assert.equal(pass.parserProblems.size(), 0);
    const close = structs(pass.ast)[0]!.closingBracket!;
    assert.equal(close.value, '/)');
    assert.equal(close.lexicalLocation!.source.getText(close.lexicalLocation!.span), '/)');
    assert.equal(close.location!.source.getText(close.location!.span), 'Close');
});

test('STRUCT recovery treats the alternative closing bracket as a synchronization boundary', () => {
    const text = 'MODULE M; PROBLEM; TYPE Broken STRUCT(/ Missing /); TYPE Good FIXED; MODEND;';
    const actual = direct(text, true);
    const expected = direct(text.replaceAll('(/', '[').replaceAll('/)', ']'), true);
    assert.ok(actual.problems.size() > 0);
    assert.deepEqual(actual.problems.toArray().map(p => p.message), expected.problems.toArray().map(p => p.message));
    assert.equal(AstDumper.dump(actual.ast), AstDumper.dump(expected.ast));
    assert.ok([...actual.semantic.typeDefinitions.keys()].some(s => s.name.value === 'Good'));
});

test('lookahead and expression recovery treat both spellings identically without changing raw tokens', () => {
    for (const [open, close] of [['[', ']'], ['(/', '/)']] as const) {
        const call = fixture(`F(A${open}1,2${close}, 3);`);
        const id = call.stream.current(); call.stream.next();
        const node = new CallStatementParser(call.context).parseAfterIdentifier(id);
        assert.ok(node);
        assert.deepEqual(node.argumentsList?.map(args => args.map(a => a.value)), [['A', open, '1', ',', '2', close], ['3']]);
        assert.equal(call.stream.eof(), true);
        const assignment = fixture(`A(B${open}1${close}) = 3;`);
        // The unsupported index expression may diagnose, but must be classified
        // as an assignment, not a call. Classification must match '[' and ']'.
        assert.equal(new AssignmentParser(assignment.context).parse(), undefined);
        assert.deepEqual(assignment.problems.toArray().map(p => p.message), [
            "Expected ')' after the argument or index list.",
            'Expected an assignment operator after the name.'
        ]);
        assert.equal(assignment.stream.eof(), true);
        const recovery = fixture(`A${open}1,2${close}, 3`);
        const expression = new StatementExpressionParser(recovery.context).parseUntil([','], 'test expression');
        assert.deepEqual(expression.values.map(v => v.value), ['A', open, '1', ',', '2', close]);
        assert.equal(recovery.stream.tokenText(recovery.stream.current()), ',');
    }
});

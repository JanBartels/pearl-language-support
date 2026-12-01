// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstKind } from '../../ast/astKind';
import type { AstNode } from '../../ast/astNode';
import { ProblemCollection } from '../../core/problemCollection';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { TokenKind } from '../../lexer/token';
import { isLookaheadBoundary } from '../../lexer/tokenStream';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { FileSource } from '../../source/fileSource';
import type { Logger } from '../../utility/logging/logger';
import { LookaheadTokenStream } from '../lookaheadTokenStream';
import { Parser } from '../parser';
import { ParserContext } from '../parserContext';
import { AssignmentParser } from '../problem/statements/assignmentParser';
import { CallStatementParser } from '../problem/statements/callStatementParser';
import { IoSegmentParser } from '../problem/statements/ioSegmentParser';
import { StatementParser } from '../problem/statements/statementParser';
import { StatementExpressionParser } from '../problem/expressions/statementExpressionParser';
import { DclDeclarationParser } from '../problem/declarations/dclDeclarationParser';

const logger: Logger = { info() {}, warn() {}, error() {} };
function fixture(text: string) {
    const source = new FileSource('file:///directive-barrier.P', text);
    const lexical = new ProblemCollection();
    const problems = new ProblemCollection();
    const input = new LexerTokenStream(source, lexical, logger);
    const stream = new LookaheadTokenStream(input);
    const context = new ParserContext(stream, problems, logger);
    return { input, stream, context, lexical, problems };
}
function assertBarrier(f: ReturnType<typeof fixture>, text = '#IF') {
    const token = f.stream.current();
    assert.equal(token.kind, TokenKind.CompilerDirective);
    assert.equal(f.stream.tokenText(token), text);
    assert.equal(f.stream.peek(1000), token);
    assert.equal(f.stream.eof(), false);
    assert.equal(f.lexical.size(), 0);
}

test('lookahead stops at successive directive tokens, not EOF, and consumption does not prefetch', () => {
    const f = fixture('A #IF #FIN @');
    const first = f.stream.current();
    const ifToken = f.stream.peek(1000);
    assert.equal(ifToken.kind, TokenKind.CompilerDirective);
    assert.equal(f.stream.current(), first);
    assert.equal(f.input.current(), ifToken);
    assert.equal(f.lexical.size(), 0);
    f.stream.next();
    assertBarrier(f);
    assert.equal(f.stream.current(), ifToken);
    f.stream.next();
    assertBarrier(f, '#FIN');
    f.stream.next();
    assert.equal(f.lexical.size(), 0);
    const eof = f.stream.peek(1000);
    assert.equal(eof.kind, TokenKind.EOF);
    assert.equal(f.lexical.size(), 1);
    f.stream.next();
    assert.equal(f.stream.current(), eof);
    assert.ok(isLookaheadBoundary(ifToken));
    assert.ok(isLookaheadBoundary(eof));
    assert.ok(!isLookaheadBoundary(first));
});

test('unbounded bracket lookahead terminates at a directive in assignment, call, READ and I/O segment grammars', () => {
    const assignment = fixture('A(1 #IF @');
    assert.equal(new AssignmentParser(assignment.context).parse(), undefined);
    assert.equal(assignment.stream.tokenText(assignment.stream.current()), '(');
    assert.equal(assignment.stream.peek(1000).kind, TokenKind.CompilerDirective);
    assert.equal(assignment.lexical.size(), 0);
    const call = fixture('F(1 #IF @');
    const identifier = call.stream.current();
    call.stream.next();
    assert.ok(new CallStatementParser(call.context).parseAfterIdentifier(identifier));
    assertBarrier(call);
    const transfer = fixture('READ(1 #IF @');
    assert.ok(new StatementParser(transfer.context).parse());
    assertBarrier(transfer);
    const segment = fixture('A(1 #IF @');
    assert.equal(new IoSegmentParser(segment.context).isSegment(), false);
    assert.equal(segment.stream.tokenText(segment.stream.current()), 'A');
    assert.equal(segment.stream.peek(1000).kind, TokenKind.CompilerDirective);
    assert.equal(segment.lexical.size(), 0);
});

test('declaration and expression recovery preserve the pending directive without reading its arguments', () => {
    const dcl = fixture('DCL A FIXED #IF @');
    assert.ok(new DclDeclarationParser(dcl.context).parse());
    assertBarrier(dcl);
    assert.ok(!dcl.problems.isEmpty());
    const expression = fixture('1 [ 2 #IF @');
    const result = new StatementExpressionParser(expression.context).parseUntil([';'], 'test expression');
    assert.equal(result.expression, undefined);
    assert.ok(result.values.every(value => value.value !== '#IF'));
    assertBarrier(expression);
});

test('prefetch cannot read the directive arguments before the preceding DCL semantic event', () => {
    const f = fixture('MODULE M; PROBLEM; DCL A INV FIXED INIT(3); #IF @;\nDCL B FIXED; MODEND;');
    const directive = f.stream.peek(1000);
    assert.equal(directive.kind, TokenKind.CompilerDirective);
    assert.equal(f.lexical.size(), 0);
    class ObservingPass extends EarlySemanticPass {
        observed = 0;
        override processNode(node: AstNode) {
            const result = super.processNode(node);
            if (node.kind === AstKind.DclDeclaration && ++this.observed === 1) {
                assert.equal(this.lookupConstant('A').kind, 'constant');
                assert.equal(this.lookupConstant('B').kind, 'unknown');
                assert.equal(f.lexical.size(), 0);
            }
            return result;
        }
    }
    const pass = new ObservingPass();
    new Parser(f.stream, f.problems, logger, pass).parse();
    assert.equal(pass.observed, 2);
    assert.equal(f.stream.eof(), true);
    assert.equal(f.lexical.size(), 1);
    assert.equal(pass.environment.scope, pass.state.translationUnitScope);
});

test('temporary recovery diagnoses each directive and makes progress at grammar-list boundaries', () => {
    for (const text of [
        '#IF 1\n#FIN; MODULE M; PROBLEM; MODEND;',
        'MODULE M; #IF 1; #FIN; SYSTEM; #IF 1; A; #FIN; PROBLEM; #IF 1; DCL B FIXED; #FIN; MODEND;',
        'MODULE M; PROBLEM; P: PROC; DCL A FIXED #IF 1; #FIN; RETURN; END; MODEND;',
        'MODULE M; PROBLEM; P: PROC; A(1 #IF 1; #FIN; RETURN; END; MODEND;',
        'MODULE M; PROBLEM; P: PROC; FOR I FROM 1 #IF 1; #FIN; RETURN; END; MODEND;',
        'MODULE M; SYSTEM; A: #IF 1; #FIN; PROBLEM; MODEND;'
    ]) {
        const f = fixture(text);
        const pass = new EarlySemanticPass();
        new Parser(f.stream, f.problems, logger, pass).parse();
        assert.equal(f.stream.eof(), true, text);
        assert.equal(pass.environment.scope, pass.state.translationUnitScope, text);
        assert.equal(f.problems.toArray().filter(p => p.message.startsWith('Unsupported compiler directive')).length,
            [...text.matchAll(/#(?:IF|FIN)/g)].length, text);
    }
});

test('FREE dispatch preserves compiler directive barriers before and inside the call tail', () => {
    for (const text of ['FREE /* comment */ #IF @', 'FREE(1 #IF @']) {
        const f = fixture(text);
        const node = new StatementParser(f.context).parse();
        assert.equal(node?.kind, text.includes('(') ? AstKind.CallStatement : AstKind.SynchronizationStatement);
        assertBarrier(f);
    }
});

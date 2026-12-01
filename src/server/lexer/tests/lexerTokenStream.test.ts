// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Lexer } from '../lexer';
import { LexerTokenStream } from '../lexerTokenStream';
import { TokenKind, isCommentToken, type Token } from '../token';
import { ProblemCollection } from '../../core/problemCollection';
import { FileSource } from '../../source/fileSource';
import { ExpandedSource } from '../../source/expandedSource';
import { LookaheadTokenStream } from '../../parser/lookaheadTokenStream';
import type { Logger } from '../../utility/logging/logger';

const logger: Logger = { info() {}, warn() {}, error() {} };

function fixture(text: string) {
    const source = new FileSource('file:///lexer-stream.P', text);
    const problems = new ProblemCollection();
    const stream = new LexerTokenStream(source, problems, logger);
    return { source, problems, stream };
}

test('compiler stream reads only on demand and retains a stable current token and EOF', () => {
    const { stream, problems } = fixture('A @');
    assert.equal(problems.size(), 0);
    const first = stream.current();
    assert.equal(stream.tokenText(first), 'A');
    assert.equal(stream.current(), first);
    stream.next();
    assert.equal(problems.size(), 0);
    const invalid = stream.current();
    assert.equal(stream.tokenText(invalid), '@');
    assert.equal(problems.size(), 1);
    assert.equal(stream.current(), invalid);
    stream.next();
    assert.equal(stream.eof(), true);
    const eof = stream.current();
    stream.next();
    assert.equal(stream.current(), eof);
    assert.equal(problems.size(), 1);
});

test('lazy tokenization matches batch lexer including comments, CRLF and lexical errors', () => {
    const { source, stream, problems } = fixture("#DEFINE A = 3;\r\n! line\r\n/*+G*/ DCL X FIXED INIT(16); @\r\n'broken");
    const batchProblems = new ProblemCollection();
    const batch = new Lexer(source, batchProblems, logger).tokenize();
    const actual: Token[] = [];
    while (!stream.eof()) {
        actual.push(stream.current());
        stream.next();
    }
    actual.push(stream.current());
    const describe = (token: Token) => [token.kind, token.location,
        stream.tokenText(token), isCommentToken(token) ? token.commentKind : undefined];
    assert.deepEqual(actual.map(describe), batch.map(describe));
    assert.deepEqual(problems.toArray(), batchProblems.toArray());
    const comments = actual.filter(isCommentToken);
    assert.equal(stream.comments.length, comments.length);
    comments.forEach((comment, i) => assert.equal(stream.comments[i], comment));
});

test('lookahead is the sole buffer and never lexes or records a token twice', () => {
    const { stream, problems } = fixture('A /* comment */ #IF @');
    const lookahead = new LookaheadTokenStream(stream);
    const comment = lookahead.peek(1);
    const directive = lookahead.peek(2);
    assert.equal(directive.kind, TokenKind.CompilerDirective);
    assert.equal(lookahead.current().kind, TokenKind.Identifier);
    assert.equal(problems.size(), 0);
    assert.equal(stream.comments.length, 1);
    assert.equal(stream.comments[0], comment);
    assert.equal(lookahead.peek(2), directive);
    assert.equal(lookahead.peek(20), directive);
    assert.equal(problems.size(), 0);
    lookahead.next();
    assert.equal(lookahead.current(), comment);
    lookahead.next();
    assert.equal(lookahead.current(), directive);
    lookahead.next();
    assert.equal(problems.size(), 0);
    const eof = lookahead.peek(20);
    assert.equal(eof.kind, TokenKind.EOF);
    assert.equal(problems.size(), 1);
    lookahead.next();
    assert.equal(lookahead.current(), eof);
    assert.equal(lookahead.peek(5), eof);
    assert.equal(stream.comments.length, 1);
    assert.equal(problems.size(), 1);
});

test('tokens preserve the expanded source and physical origin across fragments', () => {
    const root = new FileSource('file:///root.P', 'DCL ');
    const include = new FileSource('file:///defs.inc', 'A FIXED;');
    const source = new ExpandedSource(root, [
        { text: root.text, origin: { source: root, span: { start: 0, end: root.length } }, mapping: 'direct' },
        { text: include.text, origin: { source: include, span: { start: 0, end: include.length } }, mapping: 'direct' }
    ]);
    const stream = new LookaheadTokenStream(new LexerTokenStream(source, new ProblemCollection(), logger));
    const name = stream.peek(1);
    assert.equal(name.location.source, source);
    assert.equal(source.mapLocation(name.location).source, include);
    assert.equal(stream.tokenText(name), 'A');
    assert.equal(stream.getText({ start: 0, end: source.length }), 'DCL A FIXED;');
    stream.next();
    assert.equal(stream.current(), name);
});

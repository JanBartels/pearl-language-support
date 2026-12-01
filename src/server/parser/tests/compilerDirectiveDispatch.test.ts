// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { AstNode } from '../../ast/astNode';
import { ProblemCollection } from '../../core/problemCollection';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { TokenKind, type Token } from '../../lexer/token';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { ScopeKind } from '../../semantic/scope';
import { FileSource } from '../../source/fileSource';
import type { Logger } from '../../utility/logging/logger';
import { LookaheadTokenStream } from '../lookaheadTokenStream';
import { Parser } from '../parser';
import type { CompilerDirectivePosition, CompilerDirectiveSyntax, ParserCompilerDirectives } from '../parserCompilerDirectives';
import { ParserContext } from '../parserContext';
import { DclDeclarationParser } from '../problem/declarations/dclDeclarationParser';
import { StatementExpressionParser } from '../problem/expressions/statementExpressionParser';

const logger: Logger = { info() {}, warn() {}, error() {} };
function fixture(text: string) {
    const source = new FileSource('file:///directive-dispatch.P', text);
    const lexical = new ProblemCollection();
    const problems = new ProblemCollection();
    const stream = new LexerTokenStream(source, lexical, logger);
    const pass = new EarlySemanticPass();
    return { source, lexical, problems, stream, pass };
}
function textOf(token: Token): string {
    return token.location.source.getText(token.location.span);
}
function parse(f: ReturnType<typeof fixture>, receiver: ParserCompilerDirectives): AstNode {
    return new Parser(f.stream, f.problems, logger, f.pass, receiver).parse();
}

test('directive dispatch preserves arguments, exact locations, real terminators and forward progress', () => {
    const f = fixture('#DEFINE A = 3; #IF A > 2\r\n#ELSE #FIN;\n#UNKNOWN');
    const received: CompilerDirectiveSyntax[] = [];
    parse(f, { processDirective(directive, position) {
        assert.equal(position, 'translation-unit');
        received.push(directive);
    }});
    assert.deepEqual(received.map(d => [d.keyword.value, d.arguments.map(textOf), d.termination, textOf(d.terminator)]), [
        ['#DEFINE', ['A', '=', '3'], 'semicolon', ';'],
        ['#IF', ['A', '>', '2'], 'newline', '\r\n'],
        ['#ELSE', [], 'next-directive', '#FIN'],
        ['#FIN', [], 'semicolon', ';'],
        ['#UNKNOWN', [], 'eof', '']
    ]);
    for (const d of received) {
        assert.equal(d.keyword.lexicalLocation?.source, f.source);
        assert.equal(d.keyword.location?.source, f.source);
        assert.equal(f.source.getText(d.keyword.lexicalLocation!.span), d.keyword.value);
        for (const arg of d.arguments) assert.equal(arg.location.source, f.source);
    }
    assert.equal(received[4]!.terminator, f.stream.current());
    assert.ok(f.stream.eof());
    assert.ok(f.problems.isEmpty());
    assert.ok(f.lexical.isEmpty());
});

test('dispatch runs after the preceding semantic event and before fetching code after the terminator', () => {
    for (const delimiter of [';', '\r\n']) {
        const f = fixture(`MODULE M; PROBLEM; DCL A INV FIXED INIT(3); #IF A > 2${delimiter}@ MODEND;`);
        let count = 0;
        parse(f, { processDirective(directive, position) {
            ++count;
            assert.equal(position, 'problem');
            assert.equal(directive.keyword.value, '#IF');
            assert.equal(f.pass.lookupConstant('A').kind, 'constant');
            assert.ok(f.lexical.isEmpty());
        }});
        assert.equal(count, 1);
        assert.equal(f.lexical.size(), 1);
        assert.ok(f.stream.eof());
        assert.equal(f.pass.environment.scope, f.pass.state.translationUnitScope);
    }
});

test('dispatch takes place in the enclosing scope at explicit grammar-list boundaries', () => {
    const f = fixture(`
#PRE
MODULE M;
#HEAD
SYSTEM;
#SYS
A;
PROBLEM;
#PROB
DCL Global INV FIXED INIT(3);
P: PROC;
#PROC
DCL Local INV FIXED INIT(Global);
BEGIN
#BLOCK
END;
FOR I FROM 1 TO 2 REPEAT
#LOOP
END;
IF 1 == 1 THEN
#THEN
RETURN;
ELSE
#ELSEBODY
RETURN;
FIN;
END;
#AFTER
MODEND;
#POST
`);
    const seen: [string, CompilerDirectivePosition, ScopeKind | undefined][] = [];
    parse(f, { processDirective(directive, position) {
        seen.push([directive.keyword.value, position, f.pass.environment?.scope.kind]);
        if (directive.keyword.value === '#BLOCK') assert.equal(f.pass.lookupConstant('Local').kind, 'constant');
        if (directive.keyword.value === '#AFTER') assert.equal(f.pass.lookupConstant('Local').kind, 'unknown');
    }});
    assert.deepEqual(seen, [
        ['#PRE', 'translation-unit', ScopeKind.TranslationUnit], ['#HEAD', 'module', ScopeKind.Module],
        ['#SYS', 'system', ScopeKind.Module], ['#PROB', 'problem', ScopeKind.Module],
        ['#PROC', 'body', ScopeKind.Procedure], ['#BLOCK', 'body', ScopeKind.Block],
        ['#LOOP', 'body', ScopeKind.Repetition], ['#THEN', 'statement-list', ScopeKind.Procedure],
        ['#ELSEBODY', 'statement-list', ScopeKind.Procedure], ['#AFTER', 'problem', ScopeKind.Module],
        ['#POST', 'translation-unit', ScopeKind.TranslationUnit]
    ]);
    assert.ok(f.problems.isEmpty(), f.problems.toArray().map(p => p.message).join('\n'));
    assert.equal(f.pass.environment.scope, f.pass.state.translationUnitScope);
});

test('leaf productions stop at directives without dispatch; enclosing recovery dispatches once', () => {
    for (const [source, kind] of [['DCL A FIXED #IF 1;', 'dcl'], ['1 + #IF 1;', 'expression']] as const) {
        const f = fixture(source);
        const stream = new LookaheadTokenStream(f.stream);
        const receiver: ParserCompilerDirectives = { processDirective() { assert.fail('Leaf dispatched directive'); }};
        const context = new ParserContext(stream, f.problems, logger, undefined, receiver);
        if (kind === 'dcl') new DclDeclarationParser(context).parse();
        else new StatementExpressionParser(context).parseUntil([';'], 'test expression');
        assert.equal(stream.current().kind, TokenKind.CompilerDirective);
        assert.ok(!f.problems.isEmpty());
    }
    const f = fixture('MODULE M; PROBLEM; DCL A FIXED #IF 1; DCL B FIXED; MODEND;');
    let count = 0;
    parse(f, { processDirective(directive, position) {
        ++count;
        assert.equal(directive.keyword.value, '#IF');
        assert.equal(position, 'problem');
        assert.ok(!f.problems.isEmpty());
    }});
    assert.equal(count, 1);
    assert.ok(f.stream.eof());
    assert.equal(f.pass.environment.scope, f.pass.state.translationUnitScope);
});

test('directive tokens inside literals and comments do not delimit a directive frame', () => {
    const f = fixture("#UNKNOWN 'x; #IF' /* #FIN; */; #FIN\n");
    const seen: CompilerDirectiveSyntax[] = [];
    parse(f, { processDirective(directive) { seen.push(directive); }});
    assert.deepEqual(seen.map(d => [d.keyword.value, d.arguments.map(textOf)]), [
        ['#UNKNOWN', ["'x; #IF'", '/* #FIN; */']], ['#FIN', []]
    ]);
    assert.equal(f.stream.comments.length, 1);
    assert.ok(f.problems.isEmpty());
});

test('recovery after unsupported PROBLEM text keeps the directive in the module scope', () => {
    const f = fixture('MODULE M; PROBLEM; @ #IF 1; DCL A FIXED; MODEND;');
    let count = 0;
    parse(f, { processDirective(_, position) {
        ++count;
        assert.equal(position, 'problem');
        assert.equal(f.pass.environment?.scope.kind, ScopeKind.Module);
    }});
    assert.equal(count, 1);
    assert.ok(f.stream.eof());
    assert.equal(f.pass.environment.scope, f.pass.state.translationUnitScope);
});

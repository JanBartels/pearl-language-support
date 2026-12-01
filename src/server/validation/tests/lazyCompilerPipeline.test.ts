// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstDumper } from '../../ast/astDumper';
import { AstKind } from '../../ast/astKind';
import type { AstNode } from '../../ast/astNode';
import { ProblemCollection } from '../../core/problemCollection';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { ArrayTokenStream } from '../../lexer/arrayTokenStream';
import { Parser } from '../../parser/parser';
import { FileSource } from '../../source/fileSource';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { SemanticAnalyzer } from '../../semantic/semanticAnalyzer';
import { collectBlockComments } from '../analysis';
import type { Logger } from '../../utility/logging/logger';

const logger: Logger = { info() {}, warn() {}, error() {} };

function analyze(source: FileSource, lazy: boolean) {
    const problems = new ProblemCollection();
    const lexical = lazy ? new ProblemCollection() : problems;
    const batch = lazy ? undefined : new Lexer(source, lexical, logger).tokenize();
    const stream = batch ? new ArrayTokenStream(batch, source)
        : new LexerTokenStream(source, lexical, logger);
    const pass = new EarlySemanticPass();
    const ast = new Parser(stream, problems, logger, pass).parse();
    const comments = collectBlockComments(batch ?? (stream as LexerTokenStream).comments);
    const semantic = new SemanticAnalyzer().analyzeWithState(ast, pass.finish(), comments);
    return { ast: AstDumper.dump(ast), problems: lazy ? [...lexical, ...problems] : [...problems],
        diagnostics: semantic.diagnostics,
        constants: [...semantic.namedConstantValues].map(([symbol, value]) => [symbol.name.value, value]),
        comments: comments.map(comment => comment.location) };
}

test('lazy compiler pipeline preserves batch AST, constants, diagnostics and trailing comments', () => {
    for (const text of [
        'MODULE M; PROBLEM; TYPE T FIXED(15); DCL A INV T INIT(3); DCL B INV FIXED INIT(A+1); MODEND; /* tail */',
        'MODULE M; PROBLEM; DCL A @; DCL B FIXED; MODEND; /* tail */',
        'MODULE M; PROBLEM; DCL A INV FIXED INIT(3); P: PROC; BEGIN DCL Local INV FIXED INIT(A);',
        'MODULE M; PROBLEM; DCL A FIXED; MODEND; /* unterminated'
    ]) {
        const source = new FileSource('file:///lazy-pipeline.P', text);
        assert.deepEqual(analyze(source, true), analyze(source, false), text);
    }
});

test('parser commits the first declaration before lexing a distant erroneous suffix', () => {
    const source = new FileSource('file:///lazy-events.P',
        'MODULE M; PROBLEM; DCL A INV FIXED INIT(3); DCL B INV FIXED INIT(A+1); MODEND; @');
    const lexical = new ProblemCollection();
    const syntax = new ProblemCollection();
    class ObservingPass extends EarlySemanticPass {
        observed = 0;
        override processNode(node: AstNode) {
            const result = super.processNode(node);
            if (node.kind === AstKind.DclDeclaration) {
                this.observed++;
                if (this.observed === 1) {
                    assert.equal(this.lookupConstant('A').kind, 'constant');
                    assert.equal(this.lookupConstant('B').kind, 'unknown');
                    assert.equal(lexical.size(), 0);
                }
            }
            return result;
        }
    }
    const pass = new ObservingPass();
    const stream = new LexerTokenStream(source, lexical, logger);
    new Parser(stream, syntax, logger, pass).parse();
    assert.equal(pass.observed, 2);
    assert.equal(lexical.size(), 1);
    assert.equal(stream.eof(), true);
});

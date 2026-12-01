// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { Parser } from '../../parser/parser';
import { DefineDeclarationNode } from '../../ast/preproc/defineDeclarationNode';
import { TokenKind } from '../../lexer/token';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import { detectIncludeGuard } from '../includeGuardDetector';
import { FileSource } from '../../source/fileSource';
import { Preprocessor } from '../preprocessor';
import { PreprocessorContext } from '../preprocessorContext';
import { MacroTable } from '../macroTable';
import { ConditionalStack } from '../conditionalStack';
import { PreprocessorConditionalBlockStack } from '../preprocessorConditionalBlockStack';
import { PreprocessorConditionalBlockCollection } from '../preprocessorConditionalBlockCollection';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import type { Logger } from '../../utility/logging/logger';

const logger: Logger = { info() {}, warn() {}, error() {} };

function preprocess(text: string) {
    const source = new FileSource('file:///directive-case.P', text);
    const problems = new ProblemCollection();
    const tokens = new Lexer(source, problems, logger).tokenize();
    const registry = { resolveInclude: () => null, addInclude: () => {} } as unknown as DocumentRegistry;
    const context = new PreprocessorContext(registry, new MacroTable(),
        new ConditionalStack(), new PreprocessorConditionalBlockStack());
    const result = Preprocessor.createExpanded(tokens, source, context, problems, [],
        new PreprocessorConditionalBlockCollection(), logger);
    return { text: result.source.text, problems, source, result };
}

test('external preprocessor forwards uppercase #IFDEF in an active branch', () => {
    const result = preprocess('#IFDEF FLAG\nMODULE M; PROBLEM; MODEND;\n#FIN\n');
    assert.match(result.text, /#IFDEF FLAG/);
    assert.match(result.text, /MODULE M/);
    assert.match(result.text, /#FIN/);
    assert.equal(result.problems.size(), 0);
    assert.equal([...result.result.conditionalBlocks].length, 0);
});

test('uppercase #IFDEF does not open a nested conditional inside an inactive branch', () => {
    const result = preprocess('#ifdef UNKNOWN\n#IFDEF FLAG\n#endif\n'
        + 'MODULE Visible; PROBLEM; MODEND;\n');
    assert.match(result.text, /MODULE Visible/);
    assert.doesNotMatch(result.text, /#IFDEF/);
    assert.equal(result.problems.size(), 0);
});

test('lowercase #ifdef/#endif still delimit inactive sections', () => {
    const result = preprocess('#ifdef UNKNOWN\nDCL Hidden FIXED;\n#endif\n'
        + 'MODULE Visible; PROBLEM; MODEND;\n');
    assert.doesNotMatch(result.text, /Hidden/);
    assert.match(result.text, /MODULE Visible/);
    assert.equal(result.problems.size(), 0);
});

test('lexer distinguishes directive kinds by spelling, not by supported names', () => {
    const text = '#define #ifdef #include #xyz\n'
        + '#DEFINE #IF #IFDEF #IFUDEF #ELSE #FIN #INCLUDE #XYZ\n'
        + '#If #dEFINE #\n';
    const source = new FileSource('file:///directive-kinds.P', text);
    const problems = new ProblemCollection();
    const directives = new Lexer(source, problems, logger).tokenize()
        .filter(token => token.kind !== TokenKind.Newline && token.kind !== TokenKind.EOF);
    const external = ['#define', '#ifdef', '#include', '#xyz'];
    const internal = ['#DEFINE', '#IF', '#IFDEF', '#IFUDEF', '#ELSE', '#FIN', '#INCLUDE', '#XYZ'];
    const invalid = ['#If', '#dEFINE', '#'];
    assert.deepEqual(directives.map(token => [source.getText(token.location.span), token.kind]), [
        ...external.map(text => [text, TokenKind.PreprocessorDirective]),
        ...internal.map(text => [text, TokenKind.CompilerDirective]),
        ...invalid.map(text => [text, TokenKind.InvalidDirective])
    ]);
});

test('internal directives and their original locations survive external text expansion', () => {
    const text = '#DEFINE A = 3;\r\n#IF A > 2;\r\n#INCLUDE ../INCLUDE/FILE.INC SETLINE 8500;\r\n'
        + '#ELSE\r\n#XYZ\r\n#FIN\r\n';
    const expanded = preprocess(text);
    assert.equal(expanded.text, text);
    assert.equal(expanded.problems.size(), 0);
    const tokens = new Lexer(expanded.result.source, expanded.problems, logger).tokenize()
        .filter(token => token.kind === TokenKind.CompilerDirective);
    const names = ['#DEFINE', '#IF', '#INCLUDE', '#ELSE', '#XYZ', '#FIN'];
    assert.deepEqual(tokens.map(token => token.location.source.getText(token.location.span)), names);
    for (const [index, token] of tokens.entries()) {
        const name = names[index]!;
        const start = text.indexOf(name);
        assert.deepEqual(mapToOriginalLocation(token.location), {
            source: expanded.source, span: { start, end: start + name.length }
        });
    }
    assert.equal(expanded.problems.size(), 0);
});

test('external macro expansion remains active in compiler directive operands', () => {
    const expanded = preprocess('#define Limit "42"\n#DEFINE Bound = Limit;\n#IF Bound > Limit;\n#FIN\n');
    assert.match(expanded.text, /#DEFINE Bound = 42;/);
    assert.match(expanded.text, /#IF Bound > 42;/);
    assert.equal(expanded.problems.size(), 0);
    assert.equal(expanded.result.macroReferences.filter(ref => ref.definition.name === 'Limit').length, 2);
});

test('all internal directives in an externally inactive branch are omitted', () => {
    const expanded = preprocess('#ifdef UNKNOWN\n#DEFINE A 3\n#IF A\n#INCLUDE absent.INC\n'
        + '#ELSE\n#IFUDEF B\n#FIN\n#FIN\n#else\n#DEFINE Visible 1\n#endif\n');
    assert.doesNotMatch(expanded.text, /#IF|#ELSE|#FIN|#INCLUDE|#DEFINE A/);
    assert.match(expanded.text, /#DEFINE Visible 1/);
    assert.equal(expanded.problems.size(), 0);
    assert.equal([...expanded.result.conditionalBlocks].length, 1);
});

test('unknown lowercase and mixed-case directives still produce external diagnostics', () => {
    for (const directive of ['#xyz', '#Define']) {
        const expanded = preprocess(`${directive} A\nMODULE M; PROBLEM; MODEND;\n`);
        assert.ok(expanded.problems.size() > 0, directive);
        assert.doesNotMatch(expanded.text, /#xyz|#Define/);
    }
});

test('compiler directives in comments, literals and raw replacements are not physical directives', () => {
    const text = '! #IFDEF A\n/* #FIN */\nDCL C CHAR(3) INIT(\'#IF\');\n'
        + '#define X "#DEFINE A 1"\n';
    const source = new FileSource('file:///directive-trivia.P', text);
    const problems = new ProblemCollection();
    const tokens = new Lexer(source, problems, logger).tokenize();
    assert.equal(tokens.filter(token => token.kind === TokenKind.CompilerDirective).length, 0);
    assert.equal(tokens.filter(token => token.kind === TokenKind.PreprocessorDirective).length, 1);
    assert.equal(problems.size(), 0);
    const expanded = preprocess('#define X "#DEFINE A 1"\nX\n');
    const compilerTokens = new Lexer(expanded.result.source, expanded.problems, logger).tokenize();
    assert.equal(compilerTokens.filter(token => token.kind === TokenKind.CompilerDirective).length, 1);
    assert.equal(expanded.problems.size(), 0);
});

test('include guard detection retains its treatment of embedded directives', () => {
    for (const [body, expected] of [['#DEFINE A 1', true], ['DCL A FIXED; #DEFINE B 1', false]] as const) {
        const source = new FileSource('file:///guard.h', `#ifndef GUARD\n#define GUARD\n${body}\n#endif\n`);
        const problems = new ProblemCollection();
        const tokens = new Lexer(source, problems, logger).tokenize();
        assert.equal(detectIncludeGuard(tokens) !== undefined, expected);
        assert.equal(problems.size(), 0);
    }
});


test('DEFINE syntax uses the completed external expansion and retains both source locations', () => {
    const expanded = preprocess('#define Limit "42"\n#DEFINE Bound = Limit \\= 0;\n');
    const problems = new ProblemCollection();
    const root = new Parser(new LexerTokenStream(expanded.result.source, problems, logger), problems, logger).parse();
    assert.ok(expanded.problems.isEmpty());
    assert.ok(problems.isEmpty());
    const define = root.getChildren()[0] as DefineDeclarationNode;
    assert.ok(define instanceof DefineDeclarationNode);
    assert.equal(define.expression.operator?.value, '\\=');
    const operand = define.expression.left.firstTerm.firstFactor.operand;
    assert.equal(operand.kind, 'integer');
    if (operand.kind !== 'integer') throw new Error('Expected expanded integer');
    assert.equal(operand.literal.value, '42');
    assert.equal(operand.literal.lexicalLocation?.source, expanded.result.source);
    assert.equal(operand.literal.location?.source, expanded.source);
    assert.equal(expanded.source.getText(operand.literal.location?.span), 'Limit');
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { ArrayTokenStream } from '../../lexer/arrayTokenStream';
import { TokenKind } from '../../lexer/token';
import { FileSource } from '../../source/fileSource';
import { ExpandedSourceBuilder } from '../../source/expandedSource';
import { CompilerSource } from '../../source/compilerSource';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { InternalPreprocessor } from '../../preproc/internalPreprocessor';
import { Preprocessor } from '../../preproc/preprocessor';
import { PreprocessorContext } from '../../preproc/preprocessorContext';
import { MacroTable } from '../../preproc/macroTable';
import { ConditionalStack } from '../../preproc/conditionalStack';
import { PreprocessorConditionalBlockStack } from '../../preproc/preprocessorConditionalBlockStack';
import { PreprocessorConditionalBlockCollection } from '../../preproc/preprocessorConditionalBlockCollection';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import { LookaheadTokenStream } from '../lookaheadTokenStream';
import { Parser } from '../parser';
import type { CompilerDirectiveSyntax } from '../parserCompilerDirectives';
import type { CompilerIncludeSyntax } from '../preproc/compilerIncludeParser';

const logger = { info() {}, warn() {}, error() {} };
const file = (text: string) => new FileSource('file:///main.P', text);
function capture(text: string, batch = false) {
    const source = file(text);
    const lexical = new ProblemCollection();
    const problems = new ProblemCollection();
    const stream = batch
        ? new ArrayTokenStream(new Lexer(source, lexical, logger, 'compiler').tokenize(), source)
        : new LexerTokenStream(source, lexical, logger);
    const received: { frame: CompilerDirectiveSyntax; include: CompilerIncludeSyntax | undefined }[] = [];
    new Parser(stream, problems, logger, undefined, { processDirective(frame, _position, _definition, include) {
        received.push({ frame, include });
    }}).parse();
    return { source, lexical, problems, received };
}

test('compiler INCLUDE accepts documented paths and observed SETLINE spellings, retaining exact locations', () => {
    const text = '\t#INCLUDE ../EPROM.H;\r\n#INCLUDE ../INCLUDE/HTTPALL.INC SETLINE 8500;\n'
        + '#INCLUDE /H0/2e+@dir/SHA1.H SETLINE=3201; ! comment\r#INCLUDE DRAW\n';
    const f = capture(text);
    assert.deepEqual([...f.lexical, ...f.problems], []);
    const includes = f.received.map(r => r.include!);
    assert.deepEqual(includes.map(r => [r.path.value, r.setLine?.value, r.semicolon?.value]), [
        ['../EPROM.H', undefined, ';'], ['../INCLUDE/HTTPALL.INC', 8500, ';'],
        ['/H0/2e+@dir/SHA1.H', 3201, ';'], ['DRAW', undefined, undefined]
    ]);
    for (const inc of includes) {
        for (const v of [inc.path, inc.setLine, inc.semicolon]) {
            if (!v) continue;
            assert.equal(v.lexicalLocation?.source, f.source);
            assert.equal(f.source.getText(v.lexicalLocation!.span), String(v.value));
            assert.deepEqual(v.location, v.lexicalLocation);
        }
        assert.match(text.slice(0, inc.lineEnd), /[\r\n]$/);
    }
    assert.deepEqual(f.received.map(r=>r.frame.termination), Array(4).fill('include-line'));
    assert.equal(includes[0]!.lineEnd, text.indexOf('\r\n') + 2);
});

test('INCLUDE consumes exactly one whole line and rejects trailing code or directives', () => {
    const f = capture('#INCLUDE A.INC; #DEFINE Hidden = 1;\r\n#INCLUDE B.INC; DCL Bad FIXED;\n#DEFINE Kept = 2;\n');
    assert.equal(f.lexical.size(), 0);
    assert.equal(f.problems.size(), 2);
    assert.deepEqual(f.received.map(r => r.frame.keyword.value), ['#INCLUDE','#INCLUDE','#DEFINE']);
    assert.equal(f.received[0]!.include, undefined);
    assert.equal(f.received[1]!.include, undefined);
});

test('malformed paths and SETLINE arguments recover at the next physical line', () => {
    for (const line of ['#INCLUDE', '#INCLUDE ;', '#INCLUDE "file.inc";', '#INCLUDE /* comment */',
        '#INCLUDE A SETLINE;', '#INCLUDE A SETLINE=-1;', '#INCLUDE A SETLINE=1.5;',
        '#INCLUDE A SETLINE=9007199254740992;', '#INCLUDE A SETLINE=3 XYZ;', '#INCLUDE A; /* unfinished']) {
        const f = capture(`${line}\n#DEFINE Kept = 2;\n`);
        assert.equal(f.lexical.size(), 0, line);
        assert.equal(f.problems.size(), 1, line);
        assert.equal(f.received[0]?.include, undefined, line);
        assert.equal(f.received[1]?.frame.keyword.value, '#DEFINE', line);
    }
    const midline = capture('#DEFINE A = 1; #INCLUDE B;\n#DEFINE C = 2;');
    assert.equal(midline.problems.size(), 1);
    assert.match(midline.problems.toArray()[0]!.message, /start a source line/);
});

test('compiler INCLUDE frame and its keyword both bound lookahead before dispatch', () => {
    const source = file('#INCLUDE ../2E.INC;\r\n@');
    const lexical = new ProblemCollection();
    const stream = new LookaheadTokenStream(new LexerTokenStream(source, lexical, logger));
    assert.equal(stream.peek(999).kind, TokenKind.CompilerDirective);
    stream.next();
    const line = stream.peek(999);
    assert.equal(line.kind, TokenKind.CompilerIncludeLine);
    assert.equal(stream.tokenText(line), ' ../2E.INC;\r\n');
    assert.equal(lexical.size(), 0);
    stream.next();
    assert.equal(lexical.size(), 0);
    stream.current();
    assert.equal(lexical.size(), 1);
});

test('INCLUDE dispatch allows insertion even at physical EOF without publishing an EOF location', () => {
    for (const ending of ['', '\n', '\r\n']) {
        const original = file(`#INCLUDE A.INC;${ending}`);
        const builder = new ExpandedSourceBuilder(original);
        builder.appendOriginal({ source: original, span: { start: 0, end: original.length } });
        const source = new CompilerSource(builder.build());
        const lexical = new ProblemCollection();
        const problems = new ProblemCollection();
        const received: string[] = [];
        const early = new EarlySemanticPass();
        new Parser(new LexerTokenStream(source, lexical, logger), problems, logger, early, {
            processDirective(frame, _position, _definition, include) {
                received.push(frame.keyword.value);
                if (include) {
                    assert.equal(include.lineEnd, original.length);
                    assert.equal(include.path.location?.source, original);
                    // A synthetic receiver, no resolution or actual file access.
                    // A separating newline is the future include manager's concern.
                    source.insertSource(include.lineEnd, new FileSource('file:///A.INC', '\n#DEFINE Kept = 9;\n'));
                }
            }
        }).parse();
        assert.deepEqual(received, ['#INCLUDE','#DEFINE']);
        assert.deepEqual([...lexical, ...problems], []);
        assert.equal(early.lookupConstant('Kept').kind, 'constant');
        assert.equal(source.rootSource.text, original.text);
    }
});

test('external macro expansion in unquoted compiler INCLUDE paths is preserved without path lexer diagnostics', () => {
    const original = file('#define Folder "../2e+@dir"\n#INCLUDE Folder/FILE.INC SETLINE=3201;\n');
    const problems = new ProblemCollection();
    const registry = { resolveInclude: () => { assert.fail('Unexpected include resolution'); }, addInclude: () => {} } as unknown as DocumentRegistry;
    const context = new PreprocessorContext(registry, new MacroTable(), new ConditionalStack(), new PreprocessorConditionalBlockStack());
    const expanded = Preprocessor.createExpanded(new Lexer(original, problems, logger).tokenize(), original,
        context, problems, [], new PreprocessorConditionalBlockCollection(), logger).source;
    assert.match(expanded.text, /#INCLUDE \.\.\/2e\+@dir\/FILE\.INC SETLINE=3201;/);
    let result: CompilerIncludeSyntax | undefined;
    new Parser(new LexerTokenStream(expanded, problems, logger), problems, logger, undefined, {
        processDirective(_frame, _position, _definition, include) { result = include; }
    }).parse();
    assert.deepEqual(problems.toArray(), []);
    assert.equal(result?.path.value, '../2e+@dir/FILE.INC');
    const anchor = mapToOriginalLocation(result!.path.lexicalLocation!);
    assert.equal(anchor.source, original);
    assert.equal(original.getText(anchor.span), 'Folder');
    // Physical path punctuation itself is also opaque in the first phase.
    const plain = new ProblemCollection();
    new Lexer(file('#INCLUDE /H0/2e+@dir/FILE.INC;\n'), plain, logger).tokenize();
    assert.equal(plain.size(), 0);
    const followingLine = new ProblemCollection();
    new Lexer(file('#INCLUDE A; /* comment\n*/ @\n'), followingLine, logger).tokenize();
    assert.equal(followingLine.size(), 1); // ordinary PEARL lexer resumed
});

test('inactive compiler INCLUDE remains opaque and causes no dispatch or syntax diagnostics', () => {
    const source = file('#IF 0;\n#INCLUDE "invalid path" SETLINE=oops;\n#ELSE;\n#DEFINE Kept = 1;\n#FIN;\n');
    const problems = new ProblemCollection();
    const early = new EarlySemanticPass();
    const receiver = new InternalPreprocessor(early, problems, logger);
    new Parser(new LexerTokenStream(source, problems, logger, receiver), problems, logger, early, receiver).parse();
    receiver.finish();
    assert.deepEqual(problems.toArray(), []);
    assert.equal(early.lookupConstant('Kept').kind, 'constant');
});

test('batch compiler lexer uses the same include grammar while production still reports unsupported execution', () => {
    const text = '#INCLUDE ../DATA.INC SETLINE 42;\n';
    const lazy = capture(text);
    const batch = capture(text, true);
    assert.deepEqual(lazy.problems.toArray(), []);
    assert.deepEqual(batch.problems.toArray(), []);
    assert.equal(batch.received[0]?.include?.path.value, lazy.received[0]?.include?.path.value);
    assert.equal(batch.received[0]?.include?.lineEnd, lazy.received[0]?.include?.lineEnd);
    const problems = new ProblemCollection();
    const early = new EarlySemanticPass();
    const receiver = new InternalPreprocessor(early, problems, logger);
    new Parser(new LexerTokenStream(file(text), problems, logger, receiver), problems, logger, early, receiver).parse();
    assert.equal(problems.size(), 1);
    assert.match(problems.toArray()[0]!.message, /Unsupported compiler directive/);
    const bad = new ProblemCollection();
    const badEarly = new EarlySemanticPass();
    const badReceiver = new InternalPreprocessor(badEarly, bad, logger);
    new Parser(new LexerTokenStream(file('#INCLUDE ;\n'), bad, logger, badReceiver), bad, logger, badEarly, badReceiver).parse();
    assert.equal(bad.size(), 1);
});

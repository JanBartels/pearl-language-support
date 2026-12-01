// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { CompilerSource } from '../compilerSource';
import { ExpandedSourceBuilder } from '../expandedSource';
import { FileSource } from '../fileSource';
import { originalSourceFragments, type Source } from '../source';
import { mapToOriginalLocation, mapToOriginalLocations } from '../../core/sourceOffset';
import { SourceValue } from '../../core/sourceValue';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { TokenKind } from '../../lexer/token';
import { LookaheadTokenStream } from '../../parser/lookaheadTokenStream';
import { ProblemCollection } from '../../core/problemCollection';
import { Parser } from '../../parser/parser';
import { AstNode } from '../../ast/astNode';
import { InitElementNode } from '../../ast/problem/declarations/initElementNode';
import { encodeSourceGraph, decodeSourceGraph } from '../../utility/transport/sourceGraphTransport';
import { SourceValueGraphEncoder, decodeSourceValueGraph } from '../../utility/transport/sourceValueGraphTransport';
import { encodeAstGraph, decodeAstGraph } from '../../utility/transport/astGraphTransport';

const logger = { info() {}, warn() {}, error() {} };
const loc = (source: Source, start: number, end: number) => ({ source, span: { start, end } });
function fixture(text: string) {
    const file = new FileSource('file:///main.P', text);
    const builder = new ExpandedSourceBuilder(file);
    builder.appendOriginal(loc(file, 0, file.length));
    const expanded = builder.build();
    return { file, expanded, compiler: new CompilerSource(expanded) };
}

function findInitializers(node: AstNode): InitElementNode[] {
    return [...(node instanceof InitElementNode ? [node] : []), ...node.getChildren().flatMap(findInitializers)];
}

test('CompilerSource preserves external expansion and retained prefix when inserting nested sources', () => {
    const { file, expanded, compiler } = fixture('A\r\nZ');
    const first = loc(compiler, 0, 3);
    compiler.retainLocation(first);
    const originBefore = mapToOriginalLocation(first);
    const a = new FileSource('file:///a.inc', 'B\nC\n');
    const b = new FileSource('file:///b.inc', 'D\n');
    assert.deepEqual(compiler.insertSource(3, a), { start: 3, end: 7 });
    const aPrefix = loc(compiler, 3, 5);
    compiler.retainLocation(aPrefix);
    assert.deepEqual(compiler.insertSource(5, b), { start: 5, end: 7 });
    assert.equal(compiler.text, 'A\r\nB\nD\nC\nZ');
    assert.equal(expanded.text, file.text);
    assert.deepEqual(mapToOriginalLocation(first), originBefore);
    assert.deepEqual(mapToOriginalLocation(aPrefix), loc(a, 0, 2));
    assert.deepEqual(mapToOriginalLocations(loc(compiler, 3, 10)), [loc(a, 0, 2), loc(b, 0, 2), loc(a, 2, 4), loc(file, 3, 4)]);
    assert.equal(compiler.getText({ start: 3, end: 7 }), 'B\nD\n');
    assert.equal(compiler.rootSource, expanded);
});

test('CompilerSource rejects insertion behind retained lookahead or a published empty anchor', () => {
    const { compiler } = fixture('A B C');
    const input = new LookaheadTokenStream(new LexerTokenStream(compiler, new ProblemCollection(), logger));
    const third = input.peek(2);
    assert.equal(input.tokenText(third), 'C');
    const file = new FileSource('file:///include.inc', 'D');
    assert.throws(() => compiler.insertSource(2, file), /retained/);
    assert.equal(compiler.text, 'A B C');
    const eof = input.peek(3);
    assert.equal(eof.kind, TokenKind.EOF);
    assert.throws(() => compiler.insertSource(5, file), /retained/);
    assert.equal(input.peek(99), eof);
    assert.throws(() => compiler.insertSource(-1, file), /outside/);
    assert.throws(() => compiler.insertSource(1.5, file), /outside/);
    assert.throws(() => compiler.retainLocation(loc(file, 0, 1)), /does not belong/);
});

test('CompilerSource preserves lexer and lookahead identities across a controlled line-boundary insertion', () => {
    const { compiler, file } = fixture('A\r\nZ');
    const stream = new LookaheadTokenStream(new LexerTokenStream(compiler, new ProblemCollection(), logger));
    const a = stream.current();
    const newline = stream.peek(1);
    stream.next();
    assert.equal(stream.current(), newline);
    stream.next();
    const include = new FileSource('file:///a.inc', 'B\n');
    compiler.insertSource(newline.location.span.end, include);
    const b = stream.current();
    assert.equal(stream.tokenText(b), 'B');
    assert.deepEqual(mapToOriginalLocation(b.location), loc(include, 0, 1));
    stream.next(); stream.next();
    const z = stream.current();
    assert.equal(stream.tokenText(z), 'Z');
    assert.deepEqual(mapToOriginalLocation(z.location), loc(file, 3, 4));
    assert.equal(a.location.source, z.location.source);
    assert.deepEqual(mapToOriginalLocation(a.location), loc(file, 0, 1));
});

test('CompilerSource supports insertion at empty input and EOF before a location is published, but not after sealing', () => {
    const { compiler } = fixture('');
    const include = new FileSource('file:///empty.inc', 'A');
    assert.deepEqual(compiler.insertSource(0, new FileSource('file:///zero.inc', '')), { start: 0, end: 0 });
    compiler.insertSource(0, include);
    compiler.insertSource(1, include);
    assert.equal(compiler.text, 'AA');
    compiler.seal();
    compiler.seal();
    assert.equal(compiler.isSealed, true);
    assert.throws(() => compiler.insertSource(2, include), /sealed/);
    assert.equal(compiler.originalFragments.length, 2);
});

test('CompilerSource retains lexical diagnostic locations and exact physical macro pieces', () => {
    const root = new FileSource('file:///main.P', 'aM@');
    const builder = new ExpandedSourceBuilder(root);
    builder.appendOriginal(loc(root, 0, 1));
    builder.appendExpansion('BC', loc(root, 1, 2));
    builder.appendOriginal(loc(root, 2, 3));
    const compiler = new CompilerSource(builder.build());
    const pieces = originalSourceFragments(loc(compiler, 0, 4));
    assert.deepEqual(pieces, [
        { text: 'a', location: loc(root, 0, 1), generated: false },
        { text: 'BC', location: loc(root, 1, 2), generated: true },
        { text: '@', location: loc(root, 2, 3), generated: false }
    ]);
    const problems = new ProblemCollection();
    const lexer = new Lexer(compiler, problems, logger);
    lexer.nextToken(); lexer.nextToken();
    assert.equal(problems.size(), 1);
    assert.throws(() => compiler.insertSource(3, new FileSource('file:///other.inc','X')), /retained/);
    assert.deepEqual(mapToOriginalLocation(problems.toArray()[0]!.location), loc(root, 2, 3));
});

test('CompilerSource preserves literal fragments and AST physical and lexical locations across transport', () => {
    const root = new FileSource('file:///main.P', "MODULE M; PROBLEM; DCL X CHAR(8) INIT('A'M'B'); MODEND;");
    const builder = new ExpandedSourceBuilder(root);
    const macro = root.text.indexOf("M'B'");
    builder.appendOriginal(loc(root, 0, macro));
    builder.appendExpansion("'C'", loc(root, macro, macro + 1));
    builder.appendOriginal(loc(root, macro + 1, root.length));
    const expanded = builder.build();
    const compiler = new CompilerSource(expanded);
    // Run the real parser with the intermediate source, not a synthetic AST.
    const problems = new ProblemCollection();
    const ast = new Parser(new LexerTokenStream(compiler, problems, logger), problems, logger).parse();
    assert.deepEqual(problems.toArray().map(p=>p.message), []);
    const value = findInitializers(ast)[0]!.value;
    assert.equal(value.kind, 'characterString');
    if (value.kind !== 'characterString') return;
    assert.deepEqual(value.literals.map(v=>v.value), ["'A'", "'C'", "'B'"]);
    assert.deepEqual(value.literals[1]!.location, loc(root, macro, macro + 1));
    assert.ok(value.literals.every(v=>v.lexicalLocation?.source === compiler));
    compiler.seal();
    const decoded = decodeAstGraph(structuredClone(encodeAstGraph(ast, [compiler, expanded, root])));
    const result = findInitializers(decoded.root)[0]!.value;
    assert.equal(result.kind, 'characterString');
    if (result.kind !== 'characterString') return;
    assert.deepEqual(result.literals.map(v=>v.value), value.literals.map(v=>v.value));
    assert.equal(result.literals[1]!.location?.source, decoded.sourceValues.sources.roots[2]);
    assert.equal(result.literals[1]!.lexicalLocation?.source, decoded.sourceValues.sources.roots[0]);
    assert.ok(decoded.sourceValues.sources.roots[0] instanceof CompilerSource);
});

test('CompilerSource wire roundtrip restores repeated physical sources, root identity and sealing', () => {
    const { file, expanded, compiler } = fixture('A\nZ');
    const first = new FileSource('file:///same.inc', 'B\n');
    const second = new FileSource(first.uri, first.text);
    compiler.insertSource(2, first);
    compiler.insertSource(4, second);
    assert.throws(() => encodeSourceGraph([compiler]), /unsealed/);
    compiler.seal();
    const encoder = new SourceValueGraphEncoder();
    const firstValue = new SourceValue('B', loc(first, 0, 1), loc(compiler, 2, 3));
    const secondValue = new SourceValue('B', loc(second, 0, 1), loc(compiler, 4, 5));
    const a = encoder.encode(firstValue), b = encoder.encode(secondValue);
    const decoded = decodeSourceValueGraph(structuredClone(encoder.finish([compiler, expanded, file, first, second])));
    const [result, external, original, i1, i2] = decoded.sources.roots;
    assert.ok(result instanceof CompilerSource);
    assert.equal(result.rootSource, external);
    assert.equal(result.text, compiler.text);
    assert.equal(result.isSealed, true);
    assert.notEqual(i1, i2);
    assert.deepEqual(mapToOriginalLocation(loc(result, 0, 1)), loc(original!, 0, 1));
    assert.equal(decoded.resolve(a).location?.source, i1);
    assert.equal(decoded.resolve(b).location?.source, i2);
    assert.equal(decoded.resolve(a).lexicalLocation?.source, result);
    assert.equal(decoded.resolve(b).contains({ uri: first.uri, offset: 0, occurrenceSpan: { start: 2, end: 4 } }), false);
    assert.equal(decoded.resolve(b).contains({ uri: first.uri, offset: 0, occurrenceSpan: { start: 4, end: 6 } }), true);
    assert.throws(() => result.insertSource(result.length, first), /sealed/);
});

test('CompilerSource transport rejects malformed root relationships and incomplete external text', () => {
    const { compiler } = fixture('ABC');
    compiler.seal();
    const wire = encodeSourceGraph([compiler]);
    const record = wire.nodes.find(n=>n.kind === 'compiler')!;
    assert.ok(record.kind === 'compiler');
    const file = wire.nodes.find(n=>n.kind === 'file')!;
    const replace = (r: typeof record) => ({ ...wire, nodes: wire.nodes.map(n=>n.id===record.id?r:n) });
    assert.throws(() => decodeSourceGraph(replace({ ...record, rootId: file.id })), /ExpandedSource root/);
    assert.throws(() => decodeSourceGraph(replace({ ...record, fragments: [] })), /Incomplete CompilerSource root/);
    assert.throws(() => decodeSourceGraph(replace({ ...record, fragments: [...record.fragments, ...record.fragments] })), /root fragment order/);
});

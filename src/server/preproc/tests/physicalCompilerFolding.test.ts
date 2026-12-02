// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { FileSource } from '../../source/fileSource';
import { Lexer } from '../../lexer/lexer';
import { ProblemCollection } from '../../core/problemCollection';
import { FoldingRegionCollection } from '../../folding/foldingRegionCollection';
import { PhysicalPreprocessorFoldingCollector } from '../physicalPreprocessorFoldingCollector';

const logger = { info() {}, warn() {}, error() {} };

/** Physical line boundaries, before the existing LSP exclusive-end mapping. */
function collect(lines: string[], newline = '\n'): [number, number][] {
    const source = new FileSource('file:///test/Shared.INC', lines.join(newline));
    const tokens = new Lexer(source, new ProblemCollection(), logger).tokenize();
    const regions = new FoldingRegionCollection();
    PhysicalPreprocessorFoldingCollector.collect(source, tokens, regions);
    const line = (offset: number) => source.text.slice(0, offset).split('\n').length - 1;
    return regions.toArray().map(region => {
        assert.equal(region.location.source, source);
        assert.equal(source.text[region.location.span.start], '#');
        assert.equal(source.text[region.location.span.end], '#');
        return [line(region.location.span.start), line(region.location.span.end)] as [number, number];
    }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

test('physical compiler folding recognizes IF, IFDEF and IFUDEF with nested and alternative branches', () => {
    assert.deepEqual(collect([
        '#IF 0;', 'DCL A FIXED;', '#IFDEF Unknown;', 'DCL B FIXED;',
        '#ELSE;', 'DCL C FIXED;', '#FIN;', '#ELSE;',
        '#IFUDEF Missing;', 'DCL D FIXED;', '#FIN;', '#FIN;', ''
    ], '\r\n'), [[0, 7], [2, 4], [4, 6], [7, 11], [8, 10]]);
});

test('physical folding uses independent external and internal stacks even with interleaved boundaries', () => {
    assert.deepEqual(collect([
        '#ifdef Outer', '#IF 1;', 'DCL A FIXED;', '#else',
        'DCL B FIXED;', '#ELSE;', 'DCL C FIXED;', '#endif',
        'DCL D FIXED;', '#FIN;', ''
    ]), [[0, 3], [1, 5], [3, 7], [5, 9]]);
    assert.deepEqual(collect([
        '#IF 1;', '#endif', 'DCL A FIXED;', '#else',
        '#FIN;', '#ifndef Outer', '#FIN;', 'DCL B FIXED;', '#endif', ''
    ]), [[0, 4], [5, 8]]);
});

test('unmatched compiler directives cannot produce a fold to EOF or corrupt a complete inner block', () => {
    assert.deepEqual(collect([
        '#ELSE;', '#FIN;', '#IF 1;', '#IFDEF Inner;', 'DCL A FIXED;',
        '#ELSE;', 'DCL B FIXED;', '#ELSE;', 'DCL C FIXED;', '#FIN;', ''
    ]), [[3, 5], [5, 9]]);
});

test('physical compiler folding ignores quoted directives, comments, macro replacements and mixed-case directives', () => {
    assert.deepEqual(collect([
        '#define Text "#IF 1; #FIN;"',
        '! #IF 1;',
        "DCL TextValue CHAR(20) INIT('#FIN');",
        '/* #IFDEF Comment', '#ELSE;', '#FIN; */',
        '!:Flag #IF 1;', '#If 0;', '#Fin;',
        '#IFUDEF Real;', 'DCL A FIXED;', '#FIN;', ''
    ]), [[9, 11]]);
});

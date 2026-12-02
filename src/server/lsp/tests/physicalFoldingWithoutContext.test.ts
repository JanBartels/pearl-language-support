// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { TextDocument } from 'vscode-languageserver-textdocument';
import type { Logger } from '../../utility/logging/logger';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { createFoldingRangesForDocument } from '../createFoldingRangesForDocument';

const logger: Logger = { info() {}, warn() {}, error() {} };

function physicalFolds(text: string) {
    const document = TextDocument.create('file:///tests/HGuard.h', 'pearl', 1, text);
    // Simulates a shared include opened before any CodeLens context was chosen.
    return createFoldingRangesForDocument(document, undefined, undefined, logger);
}

test('a newly opened shared header folds its include guard without an analysis or selection', () => {
    const folds = physicalFolds('#ifndef GUARD\n#define GUARD\nDCL Value FIXED;\n#endif\n');
    assert.deepEqual(folds, [{ startLine: 0, endLine: 2 }]);
});

test('physical folding recognizes both branches and nested conditions without evaluating macros', () => {
    const folds = physicalFolds([
        '#ifdef FIRST',
        'DCL A FIXED;',
        '#ifndef SECOND',
        'DCL B FIXED;',
        '#endif',
        '#else',
        'DCL C FIXED;',
        '#endif',
        ''
    ].join('\n'));
    assert.deepEqual(folds, [
        { startLine: 0, endLine: 4 },
        { startLine: 2, endLine: 3 },
        { startLine: 5, endLine: 6 }
    ]);
});

test('directive-looking strings and line comments do not create folding regions', () => {
    const folds = physicalFolds([
        '! #ifdef COMMENT',
        "DCL Text CHAR(20) INIT('#ifdef STRING');",
        '! #endif',
        ''
    ].join('\n'));
    assert.deepEqual(folds, []);
});

test('block comments fold without a parent analysis or selected include occurrence', () => {
    const folds = physicalFolds('/* line one\nline two\nline three */\nDCL A FIXED;\n');
    assert.deepEqual(folds, [{ startLine: 0, endLine: 1 }]);
});

test('compiler conditionals fold without a parent analysis or selected occurrence', () => {
    const folds = physicalFolds([
        '#ifndef GUARD', '#define GUARD', '#IFDEF Flag;',
        'DCL A FIXED;', '#ELSE;', 'DCL B FIXED;', '#FIN;',
        '#endif', ''
    ].join('\n'));
    assert.deepEqual(folds, [
        { startLine: 0, endLine: 6 },
        { startLine: 2, endLine: 3 },
        { startLine: 4, endLine: 5 }
    ]);
});

test('compiler folding does not invent an EOF closure or a same-line fold', () => {
    assert.deepEqual(physicalFolds('#IF 1; #FIN;\n#IF 0;\nDCL Dead FIXED;\n'), []);
});


test('internal include folding is physical in every context, AST folding follows the selected occurrence after transport', async () => {
    const uri = 'file:///tests/Main.P';
    const headerUri = 'file:///tests/Shared.INC';
    const rootText = [
        'MODULE M; PROBLEM;', 'P: PROC;', 'DCL Flag INV FIXED INIT(0);',
        '#INCLUDE Shared.INC;', 'END;', 'Q: PROC;',
        'DCL Flag INV FIXED INIT(1);', '#INCLUDE Shared.INC;', 'END;', 'MODEND;'
    ].join('\n');
    const headerText = [
        '#IF Flag;', 'BEGIN;', 'DCL A FIXED;', 'A = 1;', 'END;',
        '#ELSE;', 'BEGIN;', 'DCL B FIXED;', 'B = 1;', 'END;', '#FIN;', ''
    ].join('\n');
    const document = TextDocument.create(headerUri, 'pearl', 1, headerText);
    const original = await new Validator(logger).analyze(
        TextDocument.create(uri, 'pearl', 1, rootText), defaultSettings,
        { resolveInclude: (_from, name) => name === 'Shared.INC'
            ? { uri: headerUri, getText: () => headerText } : null });
    assert.equal(original.hasErrors(), false);
    const result = decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    const occurrences = result.includeOccurrences.filter(o => o.sourceUri === headerUri);
    assert.equal(occurrences.length, 2);
    const physical = [{ startLine: 0, endLine: 4 }, { startLine: 5, endLine: 9 }];
    assert.deepEqual(createFoldingRangesForDocument(document, undefined, undefined, logger), physical);
    assert.deepEqual(createFoldingRangesForDocument(document, result, undefined, logger), physical);
    assert.deepEqual(createFoldingRangesForDocument(document, result, occurrences[0], logger), [
        ...physical, { startLine: 6, endLine: 8 }
    ]);
    assert.deepEqual(createFoldingRangesForDocument(document, result, occurrences[1], logger), [
        physical[0], { startLine: 1, endLine: 3 }, physical[1]
    ]);
});

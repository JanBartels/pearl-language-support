// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const config = JSON.parse(readFileSync(join(process.cwd(), 'language-configuration.json'), 'utf8'));

function words(text: string): string[] {
    return [...text.matchAll(new RegExp(config.wordPattern, 'g'))].map(match => match[0]);
}

test('editor word pattern includes every symbolic OPERATOR declaration name', () => {
    for (const operator of ['+', '-', '*', '**', '/', '//', '==', '/=', '<=', '>=', '<', '>', '<>', '><']) {
        assert.deepEqual(words(`Left${operator}Right`), ['Left', operator, 'Right']);
        assert.deepEqual(words(`OPERATOR ${operator}(`), ['OPERATOR', operator]);
    }
    assert.deepEqual(words('IF Pos < 0(31) THEN'), ['IF', 'Pos', '<', 'THEN']);
});

test('word pattern preserves identifier boundaries and separates adjacent operators', () => {
    assert.deepEqual(words('Name_1.Other2 := A+-B;'), ['Name_1', 'Other2', 'A', '+', '-', 'B']);
    assert.deepEqual(words('A**-B; C>=D; E<>F;'), ['A', '**', '-', 'B', 'C', '>=', 'D', 'E', '<>', 'F']);
});

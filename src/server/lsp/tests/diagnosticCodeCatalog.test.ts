// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DiagnosticSeverity } from 'vscode-languageserver/node';
import { LexerDiagnosticCode } from '../../lexer/lexerDiagnosticCode';
import { ParserDiagnosticCode } from '../../parser/parserDiagnosticCode';
import { PreprocDiagnosticCode } from '../../preproc/preprocDiagnosticCode';
import { SemanticDiagnosticCode } from '../../semantic/semanticDiagnostic';
import { LspDiagnosticCode } from '../lspDiagnosticCode';
import { DiagnosticSuppressionPolicy, isKnownDiagnosticCode } from '../diagnosticSuppressionPolicy';

const groups = [LexerDiagnosticCode, ParserDiagnosticCode, PreprocDiagnosticCode,
    SemanticDiagnosticCode, LspDiagnosticCode].map(group => Object.values(group));
const codes = groups.flat();
const uri = 'file:///project/Main.P';

test('documented diagnostic catalog agrees exactly with all five enums and the policy', () => {
    const catalog = readFileSync(join(__dirname, '../../DIAGNOSTIC_CODES.md'), 'utf8');
    const listed = [...catalog.matchAll(/^\| `([a-z]+\.[a-z0-9-]+)` \|/gm)].map(match => match[1]!);
    assert.equal(new Set(codes).size, codes.length);
    assert.equal(new Set(listed).size, listed.length);
    assert.deepEqual([...listed].sort(), [...codes].sort());
    assert.ok(codes.every(code => isKnownDiagnosticCode(code)));
    assert.equal(isKnownDiagnosticCode('semantic.*'), false);
    assert.equal(isKnownDiagnosticCode('semantic.not-a-real-code'), false);
});

test('all known diagnostic identities still require actual Warning severity for suppression', () => {
    const policy = new DiagnosticSuppressionPolicy(codes.map(code => ({ code, sourceUri: uri })));
    assert.deepEqual(policy.rejectedRules, []);
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    for (const code of codes) {
        const context = { sourceUri: uri, unitUri: uri };
        for (const severity of [DiagnosticSeverity.Error, DiagnosticSeverity.Information, DiagnosticSeverity.Hint]) {
            assert.equal(policy.suppresses(context, { code, severity, range, message: code }), false, code);
        }
        assert.equal(policy.suppresses(context, { code, severity: DiagnosticSeverity.Warning, range, message: code }), true, code);
    }
});

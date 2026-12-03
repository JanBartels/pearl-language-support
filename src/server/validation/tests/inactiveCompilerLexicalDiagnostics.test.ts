// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import { Severity } from '../../core/severity';
import { SemanticConstantKind } from '../../semantic/semanticConstantValue';
import { FileSource } from '../../source/fileSource';
import { defaultSettings } from '../../settings/pearlSettings';
import type { IncludeSourceResolver } from '../../preproc/includeSourceResolver';
import { preprocessCompilerInput, runCompilerFirstPass } from '../compilerFirstPass';
import { Validator } from '../validator';

const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///project/main.P';
const header = 'P=MPC604; SC=2000;\nMODULE M; PROBLEM;\n';
const footer = '\nMODEND;\n';

function fixture(text: string, includes: Record<string, string> = {}) {
    const source = new FileSource(uri, text);
    const resolver: IncludeSourceResolver = {
        resolveInclude(_from, path) {
            const content = includes[path];
            return content === undefined ? null : { uri: new URL(path, uri).href, getText: () => content };
        }
    };
    const external = new ProblemCollection();
    const input = preprocessCompilerInput(source, defaultSettings, resolver, external, logger);
    const first = runCompilerFirstPass(input, defaultSettings, resolver, logger);
    const validate = () => new Validator(logger).analyze(
        { uri, getText: () => text } as Parameters<Validator['analyze']>[0], defaultSettings, resolver);
    const value = (name: string) => [...first.state.namedConstantValues]
        .find(([symbol]) => symbol.name.value === name)?.[1];
    return { source, external, input, first, validate, value };
}

// Reduced compiler probes J00, J02 and J03 from round 6. Use the actual
// two-phase production entry point, not just the inactive compiler scanner.
for (const [name, disabled] of [
    ['J00 same-line inactive declaration', ' DCL Dead INV FIXED INIT(9);'],
    ['J02 unterminated block comment', '\n/* deliberately no closing delimiter'],
    ['J03 unterminated string', "\nDCL Dead CHAR(3) INIT('abc);"],
    ['inactive malformed numbers and characters', '\n@ 1E+ $G 12xyz']
] as const) {
    test(`${name}: no lexical error from either phase; ELSE becomes active`, async () => {
        const f = fixture(header + '#IF 0;' + disabled + '\n#ELSE; DCL Kept INV FIXED INIT(7);\n#FIN;\nDCL Result INV FIXED INIT(Kept);' + footer);
        assert.equal(f.external.size(), 0);
        assert.equal(f.first.lexicalProblems.size(), 0);
        assert.equal(f.first.parserProblems.size(), 0);
        assert.deepEqual(f.value('Result'), { kind: SemanticConstantKind.Fixed, value: 7n });
        assert.equal(f.value('Dead'), undefined);
        const result = await f.validate();
        assert.equal(result.hasErrors(), false, [...result.problems].map(p => p.message).join('\n'));
        assert.ok(result.rootAnalysis.compilerInactiveRegions.some(r => r.kind === 'conditional'));
    });
}

test('J01: a line-start FIN inside an inactive closed comment still ends the conditional', () => {
    const f = fixture(header + '#IF 0;\n/* hidden\n#FIN;\n*/\n#ELSE;\nDCL Kept INV FIXED INIT(7);\n#FIN;\nDCL Result INV FIXED INIT(Kept);' + footer);
    assert.equal(f.external.size(), 0);
    assert.equal(f.first.lexicalProblems.size(), 0);
    assert.ok([...f.first.parserProblems].some(p => /without matching/.test(p.message)), [...f.first.parserProblems].map(p => p.message).join('\n'));
    assert.ok(f.first.parserProblems.size() >= 2);
});

for (const [code, message] of [
    ['@', "Unexpected character '@'."],
    ['/* unclosed', 'Unterminated block comment.'],
    ["DCL S CHAR(3) INIT('abc);", 'Unterminated string literal.'],
    ['DCL F FLOAT INIT(1E+);', 'Expected exponent digits.']
] as const) {
    test(`active lexical error is diagnosed once, by the compiler lexer: ${message}`, async () => {
        const f = fixture(header + '#IF 0;\n#ELSE;\n' + code + '\n#FIN;' + footer);
        assert.equal(f.external.size(), 0);
        assert.equal([...f.first.lexicalProblems].filter(p => p.message === message).length, 1);
        const result = await f.validate();
        const problems = [...result.problems].filter(p => p.message === message);
        assert.equal(problems.length, 1);
        assert.equal(mapToOriginalLocation(problems[0]!.location).source.uri, uri);
    });
}

test('active compiler conditions still receive lexical diagnostics', () => {
    const f = fixture(header + '#IF @;\n#FIN;' + footer);
    assert.equal(f.external.size(), 0);
    assert.equal([...f.first.lexicalProblems].filter(p => p.message === "Unexpected character '@'.").length, 1);
});

test('nested inactive condition arguments and external inactive ordinary text have no lexical diagnostics', () => {
    const f = fixture(header + '#ifdef Missing\n@\n#endif\n#IF 0;\n#IF @;\n#FIN;\n#ELSE; DCL Kept INV FIXED INIT(7);\n#FIN;' + footer);
    assert.equal(f.external.size(), 0);
    assert.equal(f.first.lexicalProblems.size(), 0);
    assert.equal(f.first.parserProblems.size(), 0);
});

test('macro-generated compiler comments can hide provisional lexical errors; active expansion errors remain', () => {
    const f = fixture('#define Open "/*"\n#define Close "*/"\n#define Bad "@"\n' + header + 'Open @ Close\n#IF 0;\nBad\n#ELSE;\nBad\n#FIN;' + footer);
    assert.equal(f.external.size(), 0);
    const lexical = [...f.first.lexicalProblems];
    assert.equal(lexical.length, 1);
    const origin = mapToOriginalLocation(lexical[0]!.location);
    assert.equal(origin.source.getText(origin.span), 'Bad');
    assert.equal(origin.span.start, f.source.text.lastIndexOf('Bad'));
});

test('external directive lexical and syntax errors remain even in an internally inactive region', () => {
    const f = fixture(header + '#IF 0;\n#define @\n#include "missing.inc"\n#FIN;' + footer);
    assert.ok([...f.external].some(p => p.message === "Unexpected character '@'."));
    assert.ok([...f.external].some(p => p.message === 'Expected a macro name after #define.'));
    assert.ok([...f.external].some(p => p.message.includes('missing.inc') && p.severity === Severity.Error));
    assert.equal(f.first.lexicalProblems.size(), 0);
});

test('external directive diagnostics in an include retain that execution identity', () => {
    const f = fixture(header + '#include "bad.inc"\n' + footer, { 'bad.inc': '#define @\n' });
    const problem = [...f.external].find(p => p.message === "Unexpected character '@'.");
    assert.ok(problem);
    const occurrence = f.first.metadata.includeOccurrences.find(o => o.sourceUri.endsWith('/bad.inc'));
    assert.equal(problem.includeOccurrenceId, occurrence?.id);
    assert.equal(problem.location.source, occurrence?.source);
});

test('repeated external includes are judged by actual compiler activity, not file URI', async () => {
    const f = fixture(header + '#IF 0;\n#include "body.inc"\n#FIN;\n#include "body.inc"\n' + footer, { 'body.inc': '@\n' });
    const result = await f.validate();
    const problems = [...result.problems].filter(p => p.message === "Unexpected character '@'.");
    assert.equal(problems.length, 1);
    const occurrences = result.includeOccurrences.filter(o => o.sourceUri.endsWith('/body.inc'));
    assert.equal(occurrences.length, 2);
    assert.equal(problems[0]!.includeOccurrenceId, occurrences[1]!.id);
    assert.ok(result.rootAnalysis.compilerInactiveRegions.some(r => r.includeOccurrenceId === occurrences[0]!.id));
});

test('disabled switched-comment payloads remain unlexed and active payload errors are reported once', async () => {
    const f = fixture(header + '#DEFINE Off = 0;\n#DEFINE On = 1;\n!:Off @\n!:On @' + footer);
    assert.deepEqual(f.first.switchedComments.map(c => c.result.active), [false, true]);
    const result = await f.validate();
    const errors = [...result.problems].filter(p => p.message === "Unexpected character '@'.");
    assert.equal(errors.length, 1);
    assert.equal(mapToOriginalLocation(errors[0]!.location).span.start, f.source.text.lastIndexOf('@'));
});

test('internal INCLUDE is lexed only by the compiler and can skip an unclosed comment', async () => {
    const f = fixture(header + '#INCLUDE body.inc;\nDCL Result INV FIXED INIT(Kept);' + footer, {
        'body.inc': '#IF 0;\r\n/* unclosed\r\n#ELSE; DCL Kept INV FIXED INIT(7);\r\n#FIN;\r\n'
    });
    assert.equal(f.external.size(), 0);
    assert.equal(f.first.lexicalProblems.size(), 0);
    assert.equal(f.first.parserProblems.size(), 0);
    assert.deepEqual(f.value('Result'), { kind: SemanticConstantKind.Fixed, value: 7n });
    const result = await f.validate();
    assert.equal(result.hasErrors(), false);
    const occurrence = result.includeOccurrences.find(o => o.sourceUri.endsWith('/body.inc'));
    assert.ok(occurrence);
    assert.ok(result.rootAnalysis.compilerInactiveRegions.some(r => r.includeOccurrenceId === occurrence.id));
});

test('an active external directive retains lexical problems at EOF, including an unclosed trailing comment', () => {
    const f = fixture(header + 'MODEND;\n#define Flag /* unclosed');
    assert.equal([...f.external].filter(p => p.message === 'Unterminated block comment.').length, 1);
    assert.equal(f.first.lexicalProblems.size(), 0);
});

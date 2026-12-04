// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DiagnosticSeverity, DiagnosticTag, type Diagnostic } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { SemanticDiagnosticCode as S } from '../../semantic/semanticDiagnostic';
import { PreprocDiagnosticCode as P } from '../../preproc/preprocDiagnosticCode';
import { mapDiagnostics } from '../diagnosticMapper';
import { resolveSourceDiagnosticSuppression } from '../sourceDiagnosticSuppressionResolver';
import { DiagnosticPublicationManager } from '../diagnosticPublicationManager';
import { DiagnosticSuppressionPolicy } from '../diagnosticSuppressionPolicy';
import { collectCrossUnitUnusedFacts } from '../crossUnitUnusedFacts';
import { LspDiagnosticCode as L } from '../lspDiagnosticCode';

const main = 'file:///project/Main.P';
const header = 'file:///project/API.H';
const unused = S.UnusedSymbol;
const directive = (action: string, codes: string = unused) => `! pearl-lsp: ${action} ${codes}`;
const program = (body: string) => `MODULE M;\nPROBLEM;\n${body}\nMODEND;`;
async function analyze(text: string, include?: string) {
    const docs = new Map([[main, TextDocument.create(main, 'pearl', 1, text)]]);
    if (include !== undefined) docs.set(header, TextDocument.create(header, 'pearl', 1, include));
    const registry = { get: (uri: string) => docs.get(uri) ?? null,
        resolveInclude: (_uri: string, name: string) => name === 'API.H' ? docs.get(header) ?? null : null
    } as unknown as import('../../utility/documentRegistry').DocumentRegistry;
    const validator = new Validator({} as import('../../utility/workspace').WorkspaceManager, registry,
        { info() {}, warn() {}, error() {} });
    const original = await validator.analyze(docs.get(main)!, defaultSettings);
    const result = decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    const before = structuredClone(encodeAnalysisResult(result));
    const { policy, diagnostics } = resolveSourceDiagnosticSuppression(result);
    assert.deepEqual(encodeAnalysisResult(result), before);
    const mapped = mapDiagnostics(result.problems, registry);
    const warnings = (uri = main, code: string = unused) => (mapped.get(uri) ?? []).filter(d => d.code === code && d.severity === DiagnosticSeverity.Warning);
    const states = (uri = main, code: string = unused) => warnings(uri, code).map(d => policy.suppresses({sourceUri: uri, unitUri: main}, d));
    const latest = new Map<string, Diagnostic[]>();
    const publisher = new DiagnosticPublicationManager((uri, ds) => latest.set(uri, ds));
    for (const [uri, ds] of diagnostics) mapped.set(uri, [...(mapped.get(uri) ?? []), ...ds]);
    publisher.publish(main, mapped, result.includedSourceUris, result.includeOccurrences, collectCrossUnitUnusedFacts(result, registry), policy);
    return { result, policy, diagnostics, mapped, warnings, states, latest, publisher };
}

test('range directives independently track codes and retain dimming', async () => {
    const a = await analyze(program(`${directive('disable', `${unused}, ${P.UnusedMacro}`)}\nDCL A FIXED;\n${directive('disable')}\nDCL B FIXED;\n${directive('enable')}\nDCL C FIXED;\n#define UNUSED\n${directive('enable', P.UnusedMacro)}`));
    assert.deepEqual(a.states(), [true, true, false]);
    assert.deepEqual(a.states(main, P.UnusedMacro), [true]);
    assert.equal(a.diagnostics.size, 0);
    const ds = a.latest.get(main)!.filter(d => d.code === unused);
    assert.equal(ds.filter(d => d.severity === DiagnosticSeverity.Hint && d.tags?.includes(DiagnosticTag.Unnecessary)).length, 2);
    assert.equal(ds.filter(d => d.severity === DiagnosticSeverity.Warning).length, 1);
});

test('next-line targets the physical line, not the next nonblank line', async () => {
    const a = await analyze(program(`${directive('disable-next-line')}\nDCL A FIXED; DCL B FIXED;\n${directive('disable-next-line')}\n\nDCL C FIXED;\n${directive('disable-next-line')}\n! ordinary comment\nDCL D FIXED;`));
    assert.deepEqual(a.states(), [true, true, false, false]);
});

test('next targets multiline declaration and not a same-line successor', async () => {
    const a = await analyze(program(`${directive('disable-next')}\n! ordinary comment\nDCL\n A FIXED,\n B FIXED; DCL C FIXED;`));
    assert.deepEqual(a.states(), [true, true, false]);
    assert.equal(a.diagnostics.size, 0);
});

test('block comment can target a same-line declaration', async () => {
    const a = await analyze(program(`/* pearl-lsp: disable-next ${unused} */ DCL A FIXED; DCL B FIXED;`));
    assert.deepEqual(a.states(), [true, false]);
});

test('external inactive comments do not disable or enable', async () => {
    const a = await analyze(program(`#ifdef NEVER\n${directive('disable')}\n${directive('typo')}\n#endif\nDCL A FIXED;\n${directive('disable')}\n#ifdef NEVER\n${directive('enable')}\n#endif\nDCL B FIXED;`));
    assert.deepEqual(a.states(), [false, true]);
    assert.equal(a.diagnostics.size, 0);
});

test('internal inactive comments have no effect', async () => {
    const a = await analyze(program(`#IF 0;\n${directive('disable')}\n${directive('typo')}\n#FIN;\nDCL A FIXED;`));
    assert.deepEqual(a.states(), [false]);
    assert.equal(a.diagnostics.size, 0);
});

test('comment-shaped string is not a directive', async () => {
    const a = await analyze(program(`DCL Text CHAR(100) INIT('! pearl-lsp: disable ${unused}');\nDCL A FIXED;`));
    assert.deepEqual(a.states(), [false, false]);
});

test('external include has independent range state', async () => {
    const a = await analyze(program(`${directive('disable')}\n#include "API.H"\nDCL Root FIXED;`), 'DCL Api FIXED;');
    assert.deepEqual(a.states(), [true]);
    assert.deepEqual(a.states(header), [false]);
    const b = await analyze(program('#include "API.H"\nDCL Root FIXED;'), `${directive('disable')}\nDCL Api FIXED;`);
    assert.deepEqual(b.states(), [false]);
    assert.deepEqual(b.states(header), [true]);
});

test('active comments in repeated include executions are independent', async () => {
    const a = await analyze(program(`#define SUPPRESS\n#include "API.H"\n#undef SUPPRESS\n#include "API.H"`), `#ifdef SUPPRESS\n${directive('disable', P.MacroNotDefined)}\n#endif\n#undef MISSING`);
    assert.deepEqual(a.states(header, P.MacroNotDefined).sort(), [false, true]);
});

test('next targets external directive without crossing into an include', async () => {
    const a = await analyze(program(`${directive('disable-next', P.UnusedMacro)}\n#define FIRST\n#define SECOND\n${directive('disable-next')}\n#include "API.H"\nDCL Root FIXED;`), 'DCL Api FIXED;');
    assert.deepEqual(a.states(main, P.UnusedMacro), [true, false]);
    assert.deepEqual(a.states(header), [false]);
    assert.deepEqual(a.states(), [false]);
    assert.equal(a.diagnostics.size, 0);
});

test('next targets only opening conditional directive, not its body', async () => {
    const a = await analyze(program(`${directive('disable-next')}\n#ifndef NEVER\nDCL A FIXED;\n#endif\n${directive('disable-next')}\n#IF 1;\nDCL B FIXED;\n#FIN;`));
    assert.deepEqual(a.states(), [false, false]);
    assert.equal(a.diagnostics.size, 0);
});

test('unknown codes preserve valid siblings; malformed, unmatched and missing directives report LSP errors', async () => {
    const a = await analyze(program(`${directive('disable-next', `${unused}, semantic.made-up`)}\nDCL A FIXED;\n${directive('enable')}\n${directive('disable', `${unused},`)}\nDCL B FIXED;\n${directive('disable-next')}\n`));
    assert.deepEqual(a.states(), [true, false]);
    assert.deepEqual(a.diagnostics.get(main)?.map(d => d.code), [L.UnknownSuppressionCode, L.UnmatchedSuppressionEnable, L.InvalidSuppressionDirective, L.MissingSuppressionTarget]);
    assert.ok(a.diagnostics.get(main)?.every(d => d.severity === DiagnosticSeverity.Error));
    assert.ok(!a.result.problems.toArray().some(p => String(p.code).startsWith('lsp.')));
});

test('a removed comment restores warnings from the new unit result', async () => {
    const a = await analyze(program(`${directive('disable-next')}\nDCL A FIXED;`));
    assert.deepEqual(a.states(), [true]);
    const b = await analyze(program('DCL A FIXED;'));
    a.publisher.publish(main, b.mapped, b.result.includedSourceUris, b.result.includeOccurrences, [], b.policy);
    assert.equal(a.latest.get(main)?.find(d => d.code === unused)?.severity, DiagnosticSeverity.Warning);
});

test('next covers the entire multiline PUT and GET format lists, without affecting successors', async () => {
    const a = await analyze(`P=MPC603; SC=2000; MODULE M;
SYSTEM; Disk:/ED/IO8641;
PROBLEM; SPC Disk DATION INOUT ALPHIC;
DCL A FIXED, VarBit BIT(8);
Main: TASK MAIN;
${directive('disable-next', `${S.IncompatibleFormattedIoFormat}, ${S.ExcessFormattedIoFormats}`)}
PUT
 A, VarBit
TO Disk BY
 (4096)(X,F(5)),
 B;
PUT A,VarBit TO Disk BY (4096)(X,F(5)),B;
${directive('disable-next', S.ExcessFormattedIoFormats)}
GET A
FROM Disk BY
 F(5),
 F(5);
GET A FROM Disk BY F(5),F(5);
END; MODEND;`);
    const errors = (a.mapped.get(main) ?? []).filter(d => d.code === S.IncompatibleFormattedIoFormat);
    assert.equal(errors.length, 2);
    assert.ok(errors.every(d => d.severity === DiagnosticSeverity.Error && !a.policy.suppresses({sourceUri: main, unitUri: main}, d)));
    assert.deepEqual(a.states(main, S.ExcessFormattedIoFormats), [true, false, true, false]);
    assert.equal(a.diagnostics.size, 0);
});

test('aggregated unused macro is suppressed only when all executions are covered', async () => {
    const root = program('#define SUPPRESS\n#include "API.H"\n#undef SUPPRESS\n#undef UNUSED\n#include "API.H"');
    const a = await analyze(root, `#ifdef SUPPRESS\n${directive('disable', P.UnusedMacro)}\n#endif\n#define UNUSED`);
    assert.deepEqual(a.states(header, P.UnusedMacro), [false]);
    const b = await analyze(root, `${directive('disable', P.UnusedMacro)}\n#define UNUSED`);
    assert.deepEqual(b.states(header, P.UnusedMacro), [true]);
});

test('next targets an entire named procedure', async () => {
    const a = await analyze(program(`${directive('disable-next')}\nMain: PROC;\nDCL A FIXED;\nBEGIN;\nDCL B FIXED;\nEND;\nEND;\nDCL C FIXED;`));
    assert.ok(a.warnings().some(d => d.message.includes("'A'")));
    for (const warning of a.warnings()) {
        const expected = !warning.message.includes("'C'");
        assert.equal(a.policy.suppresses({sourceUri: main, unitUri: main}, warning), expected, warning.message);
    }
    assert.equal(a.diagnostics.size, 0);
});

test('internal include preserves physical scope', async () => {
    const a = await analyze(program(`${directive('disable-next')}\n#INCLUDE API.H;\nDCL A FIXED;`), 'DCL Api FIXED;');
    assert.deepEqual(a.states(), [false]);
    assert.deepEqual(a.states(header), [false]);
    assert.equal(a.diagnostics.size, 0);
});

test('active physical comments in internal includes are effective', async () => {
    const a = await analyze(program('#INCLUDE API.H;\nDCL Root FIXED;'), `${directive('disable-next')}\nDCL Api FIXED;`);
    assert.deepEqual(a.states(), [false]);
    assert.deepEqual(a.states(header), [true]);
    assert.equal(a.diagnostics.size, 0);
});

test('next does not skip a malformed declaration or bridge a physical include boundary', async () => {
    const a = await analyze(program(`${directive('disable-next')}\nDCL ;\nDCL A FIXED;`));
    assert.deepEqual(a.states(), [false]);
    assert.equal(a.diagnostics.get(main)?.[0]?.code, L.MissingSuppressionTarget);
    const b = await analyze(program(`${directive('disable-next')}\nDCL\n#include "API.H"\nDCL Root FIXED;`), 'Api FIXED;');
    assert.ok(b.states().every(state => !state));
    assert.ok(b.states(header).every(state => !state));
    assert.equal(b.diagnostics.get(main)?.[0]?.code, L.MissingSuppressionTarget);
});

test('next-line respects physical CR and CRLF line boundaries', async () => {
    for (const eol of ['\r\n', '\r']) {
        const a = await analyze(program(`${directive('disable-next-line')}\nDCL A FIXED;\nDCL B FIXED;`).replaceAll('\n', eol));
        assert.deepEqual(a.states(), [true, false]);
    }
});

test('macro-generated comment does not create source rules', async () => {
    const a = await analyze(program(`#define MARK "/* pearl-lsp: disable ${unused} */"\nMARK\nDCL A FIXED;`));
    assert.deepEqual(a.states(), [false]);
    assert.equal(a.diagnostics.size, 0);
});


test('local enable cannot override project rules, and a parent range resumes after an include', async () => {
    const a = await analyze(program(`${directive('disable')}\nDCL Before FIXED;\n#include "API.H"\nDCL After FIXED;\n${directive('enable')}\nDCL Visible FIXED;`), 'DCL Api FIXED;');
    assert.deepEqual(a.states(), [true, true, false]);
    assert.deepEqual(a.states(header), [false]);
    const raw = encodeAnalysisResult(a.result);
    const before = structuredClone(a.latest.get(main));
    a.publisher.setSuppressionPolicy(new DiagnosticSuppressionPolicy([{ code: unused, sourceUri: main }]));
    assert.equal(a.latest.get(main)?.filter(d => d.code === unused && d.severity === DiagnosticSeverity.Warning).length, 0);
    assert.equal(a.latest.get(header)?.filter(d => d.code === unused && d.severity === DiagnosticSeverity.Warning).length, 1);
    a.publisher.setSuppressionPolicy(new DiagnosticSuppressionPolicy());
    assert.deepEqual(a.latest.get(main), before);
    assert.deepEqual(encodeAnalysisResult(a.result), raw);
});

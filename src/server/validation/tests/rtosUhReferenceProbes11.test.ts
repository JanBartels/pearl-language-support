// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import type { Location } from '../../core/location';
import { Severity } from '../../core/severity';
import { SemanticDiagnosticCode as Code, SemanticDiagnosticSeverity } from '../../semantic/semanticDiagnostic';
import { defaultSettings } from '../../settings/pearlSettings';
import { Validator } from '../validator';
import { assertRound11Listing } from './rtosUhProbeListing';

const folder = join(__dirname, 'fixtures', 'rtosUhCompilerProbes', 'TEST11');
const logger = { info() {}, warn() {}, error() {} };
const literal = Code.MutableReferenceToCharacterLiteral;
const result = Code.InvariantReferenceResult;
interface Expected {
    readonly compilerLines: readonly number[];
    readonly aborted?: boolean;
    readonly error?: readonly [number, Code];
    readonly additionalError?: readonly [number, Code];
    readonly warning?: readonly [number, Code];
    readonly open?: string;
}
const writableLiteral: Expected = {
    compilerLines: [12], error: [12, literal]
};
const cases: Readonly<Record<string, Expected>> = {
    O00: writableLiteral, O01: writableLiteral, O02: writableLiteral,
    O03: writableLiteral, O04: writableLiteral, O05: writableLiteral,
    O06: { compilerLines: [] },
    O07: { compilerLines: [10], aborted: true, error: [10, result] },
    O08: { compilerLines: [8], error: [8, result] },
    O09: { compilerLines: [8], error: [8, result] },
    // P20 and P22 isolate the two independently invalid header properties.
    O10: { compilerLines: [9], aborted: true, error: [9, result], additionalError: [9, Code.UnsupportedOperatorDeclaration] },
    O11: { compilerLines: [] }, O12: writableLiteral
};
const usageWarnings = new Set([Code.UnusedSymbol, Code.ReadButNeverWritten, Code.WrittenButNeverRead]);
function line(location: Location, uri: string): number {
    const loc = mapToOriginalLocation(location);
    assert.equal(loc.source.uri, uri);
    return loc.source.text.slice(0, loc.span.start).split(/\r\n|\r|\n/).length;
}

test('RTOS-UH TEST11: complete original source/listing pairs and RUNTEST', () => {
    const names = Object.keys(cases);
    for (const extension of ['.P', '.LP']) {
        assert.deepEqual(readdirSync(folder).filter(name => name.endsWith(extension)).sort(), names.map(id => id + extension));
    }
    const script = readFileSync(join(folder, 'RUNTEST'), 'ascii');
    assert.deepEqual([...script.matchAll(/^FOR PROBE IN -W ([^\r\n]+)$/gm)].flatMap(match => match[1]!.split(' ')), names);
    assert.match(script, /P SI=\$PROBE\.P LO=\$PROBE\.LP CO=NO/);
});

for (const [id, expected] of Object.entries(cases)) {
    test(`RTOS-UH TEST11/${id}: ${expected.open ? 'OPEN: ' + expected.open : 'original compiler probe'}`, async () => {
        const filename = join(folder, id + '.P');
        const uri = pathToFileURL(filename).href;
        const text = readFileSync(filename, 'ascii');
        const listing = assertRound11Listing(text, readFileSync(join(folder, id + '.LP'), 'latin1'));
        assert.equal(listing.aborted, expected.aborted ?? false);
        assert.deepEqual(listing.errorLines, expected.compilerLines);
        const analysis = await new Validator(logger).analyze(
            { uri, getText: () => text } as Parameters<Validator['analyze']>[0],
            { ...defaultSettings, compilerFamily: 'powerpc', macros: {} },
            { resolveInclude() { assert.fail('Unexpected include'); } });
        const context = analysis.rootAnalysis.semanticContext;
        assert.ok(context);
        const errors = [...analysis.problems].filter(p => p.severity === Severity.Error);
        const actualLines = errors.map(p => line(p.location, uri));
        const expectedErrors = [expected.error, expected.additionalError].filter(e => e !== undefined);
        assert.deepEqual(actualLines, expectedErrors.map(e => e[0]));
        const compared = listing.aborted ? actualLines.slice(0, 1) : actualLines;
        const measured = listing.aborted ? listing.errorLines.slice(0, 1) : listing.errorLines;
        assert.equal(JSON.stringify(compared) === JSON.stringify(measured), !expected.open,
            'Review measured divergence explicitly');
        assert.deepEqual(context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error)
            .map(d => [line(d.location, uri), d.code]), expectedErrors);
        const warnings = context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Warning && !usageWarnings.has(d.code));
        assert.deepEqual(warnings.map(d => [line(d.location, uri), d.code]), expected.warning ? [expected.warning] : []);
        for (const warning of warnings) {
            assert.ok([...analysis.problems].some(p => p.severity === Severity.Warning && p.message === warning.message && line(p.location, uri) === line(warning.location, uri)));
        }
    });
}

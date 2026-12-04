// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import type { Location } from '../../core/location';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import { Severity } from '../../core/severity';
import type { SemanticContext } from '../../semantic/semanticContext';
import { SemanticDiagnosticSeverity } from '../../semantic/semanticDiagnostic';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { Validator } from '../validator';
import { assertRound12Listing } from './rtosUhProbeListing';

// Compiler errors are measured. Errors and bindings below record the current
// LSP baseline, not compiler expectations. OPEN cases are NOT approved differences.
interface Expected {
    readonly compiler: readonly number[];
    readonly aborted: boolean;
    readonly errors: readonly (readonly [number, string])[];
    readonly declarations: readonly number[];
    readonly bindings: readonly (readonly [number, number])[];
    /** Source lines of selected operator calls with a rejected transfer. */
    readonly rejected?: readonly number[];
    readonly open?: string;
}
const cases: Readonly<Record<string, Expected>> = {
    P00: { compiler: [26,27], aborted: false, errors: [[26,"semantic.invalid-expression-operands"],[27,"semantic.invalid-expression-operands"]], declarations: [9], bindings: [[21,9],[22,9],[23,9],[24,9],[25,9]] },
    P01: { compiler: [20,21], aborted: false, errors: [[20,"semantic.invalid-expression-operands"],[21,"semantic.invalid-expression-operands"]], declarations: [9], bindings: [[22,9],[23,9],[24,9],[25,9]] },
    P02: { compiler: [24,25], aborted: false, errors: [[24,"semantic.invalid-expression-operands"],[25,"semantic.invalid-expression-operands"]], declarations: [9], bindings: [[20,9],[21,9],[22,9],[23,9]] },
    P03: { compiler: [19,20], aborted: false, errors: [[19,"semantic.invalid-expression-operands"],[20,"semantic.invalid-expression-operands"]], declarations: [9], bindings: [[21,9],[22,9],[23,9]] },
    P04: { compiler: [22,24,26], aborted: false, errors: [[22,"semantic.invalid-assignment-value-type"],[24,"semantic.invalid-assignment-value-type"],[26,"semantic.invalid-assignment-value-type"]], declarations: [9,12], bindings: [[21,9],[22,9],[23,9],[24,9],[25,9],[26,9]] },
    P05: { compiler: [21,23,25], aborted: false, errors: [[21,"semantic.invalid-assignment-value-type"],[23,"semantic.invalid-assignment-value-type"],[25,"semantic.invalid-assignment-value-type"]], declarations: [9,12], bindings: [[21,9],[22,9],[23,9],[24,9],[25,9],[26,9]] },
    P06: { compiler: [20], aborted: false, errors: [[20,"semantic.invalid-assignment-value-type"]], declarations: [9,12], bindings: [[19,9],[20,9]] },
    P07: { compiler: [19], aborted: false, errors: [[19,"semantic.invalid-assignment-value-type"]], declarations: [9,12], bindings: [[19,9],[20,9]] },
    P08: { compiler: [22,24], aborted: false, errors: [[22,"semantic.invalid-assignment-value-type"],[24,"semantic.invalid-assignment-value-type"]], declarations: [10,13], bindings: [[21,10],[22,10],[23,10],[24,10]] },
    P09: { compiler: [21,23], aborted: false, errors: [[21,"semantic.invalid-assignment-value-type"],[23,"semantic.invalid-assignment-value-type"]], declarations: [10,13], bindings: [[21,10],[22,10],[23,10],[24,10]] },
    P10: { compiler: [24,25], aborted: false, errors: [[24,"semantic.invalid-expression-operands"],[25,"semantic.invalid-expression-operands"]], declarations: [12,15], bindings: [[22,12],[23,15]] },
    P11: { compiler: [10,15,16], aborted: false, errors: [[10,"semantic.invalid-return-type"],[15,"semantic.invalid-expression-operands"],[16,"semantic.invalid-expression-operands"]], declarations: [9], bindings: [] },
    P12: { rejected: [19], compiler: [19], aborted: false, errors: [[19,"semantic.invalid-identification-argument"]], declarations: [9,12], bindings: [[18,9],[19,9]] },
    P13: { compiler: [], aborted: false, errors: [], declarations: [9,12], bindings: [[18,9],[19,9]] },
    P14: { rejected: [18], compiler: [18], aborted: false, errors: [[18,"semantic.invalid-identification-argument"]], declarations: [9,12], bindings: [[17,9],[18,9]] },
    P15: { compiler: [], aborted: false, errors: [], declarations: [9,12], bindings: [[17,9],[18,9]] },
    P16: { compiler: [20], aborted: false, errors: [[20,"semantic.invalid-assignment-value-type"]], declarations: [9,12], bindings: [[19,9],[20,9]] },
    P17: { compiler: [19], aborted: false, errors: [[19,"semantic.invalid-assignment-value-type"]], declarations: [9,12], bindings: [[19,9],[20,9]] },
    P18: { compiler: [], aborted: false, errors: [], declarations: [9,12], bindings: [[19,9],[20,9],[21,12],[22,12]] },
    P19: { compiler: [23,25,26,28], aborted: false, errors: [[23,"semantic.invalid-expression-operands"],[25,"semantic.invalid-expression-operands"],[26,"semantic.invalid-expression-operands"],[28,"semantic.invalid-expression-operands"]], declarations: [9,12], bindings: [[24,9],[27,12]] },
    P20: { compiler: [10,11,12], aborted: true, errors: [[10,"semantic.invariant-reference-result"]], declarations: [10], bindings: [] },
    P21: { compiler: [], aborted: false, errors: [], declarations: [10], bindings: [] },
    P22: { compiler: [9,10,11], aborted: true, errors: [[9,"semantic.unsupported-operator-declaration"]], declarations: [], bindings: [] },
    P23: { compiler: [], aborted: false, errors: [], declarations: [9,12,15,18,21], bindings: [[27,9],[28,9],[29,12],[30,12],[31,15],[32,15],[33,18],[34,18],[35,21],[36,21]] },
};
const folder = join(__dirname, 'fixtures', 'rtosUhCompilerProbes', 'OPERATOR12');
const logger = { info() {}, warn() {}, error() {} };
function line(location: Location | undefined, uri: string): number {
    assert.ok(location);
    const loc = mapToOriginalLocation(location);
    assert.equal(loc.source.uri, uri);
    return loc.source.text.slice(0, loc.span.start).split(/\r\n|\r|\n/).length;
}
function checkContext(context: SemanticContext, uri: string, expected: Expected): void {
    assert.deepEqual(context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error)
        .map(d => [line(d.location, uri), d.code]), expected.errors);
    const index = context.operators;
    assert.deepEqual([...index.declarations.keys()].map(d => line(d.location, uri)).sort((a,b) => a-b), expected.declarations);
    const sites = [...index.bindings];
    assert.deepEqual(sites.map(([site, declaration]) => [line(site.location, uri), line(declaration.location, uri)])
        .sort((a,b) => a[0]! - b[0]!), expected.bindings);
    assert.equal(context.calls.model.calls.filter(call => call.form === 'operator' && call.target.kind === 'static').length, sites.length);
    for (const [site, declaration] of sites) {
        assert.equal(index.lookup(site), index.declarations.get(declaration));
        const call = context.calls.atSite(site);
        assert.ok(call);
        assert.equal(call.form, 'operator');
        assert.deepEqual(call.target, {kind: 'static', declaration});
        assert.equal(call.validation, expected.rejected?.includes(line(site.location, uri)) ? 'notAccepted' : 'accepted');
        assert.ok(context.calls.incoming(declaration).includes(call));
        if (call.caller) assert.ok(context.calls.outgoing(call.caller).includes(call));
        assert.ok(index.occurrences.find(group => group.declaration === declaration)?.references.includes(site));
    }
}

test('RTOS-UH OPERATOR12: complete original source/listing pairs and RUNTEST', () => {
    const names = Object.keys(cases);
    for (const extension of ['.P', '.LP']) {
        assert.deepEqual(readdirSync(folder).filter(name => name.endsWith(extension)).sort(), names.map(id => id + extension));
    }
    const script = readFileSync(join(folder, 'RUNTEST'), 'ascii');
    assert.deepEqual([...script.matchAll(/^FOR PROBE IN -W ([^\r\n]+)$/gm)].flatMap(match => match[1]!.split(' ')), names);
    assert.match(script, /P SI=\$PROBE\.P LO=\$PROBE\.LP CO=NO/);
});
for (const [id, expected] of Object.entries(cases)) {
    test(`RTOS-UH OPERATOR12/${id}: ${expected.open ? 'OPEN: ' + expected.open : 'measured primary error lines'}`, async () => {
        const filename = join(folder, id + '.P');
        const uri = pathToFileURL(filename).href;
        const text = readFileSync(filename, 'ascii');
        const listingText = readFileSync(join(folder, id + '.LP'), 'latin1');
        const listing = assertRound12Listing(text, listingText);
        assert.equal(listing.aborted, expected.aborted);
        assert.deepEqual(listing.errorLines, expected.compiler);
        if (id === 'P12' || id === 'P14') assert.match(listingText, /You cannot modify invariant objects!/);
        if (id === 'P20') assert.match(listingText, /Data- or object-types do not match/);
        if (id === 'P22') assert.match(listingText, /Syntax violation/);
        const result = await new Validator(logger).analyze(
            { uri, getText: () => text } as Parameters<Validator['analyze']>[0],
            { ...defaultSettings, compilerFamily: 'powerpc', macros: {} },
            { resolveInclude() { assert.fail('Unexpected include'); } });
        const actual = [...result.problems].filter(p => p.severity === Severity.Error)
            .map(p => line(p.location, uri)).sort((a,b) => a-b);
        assert.deepEqual(actual, expected.errors.map(e => e[0]).sort((a,b) => a-b));
        const measured = listing.aborted ? listing.errorLines.slice(0, 1) : listing.errorLines;
        const compared = listing.aborted ? actual.slice(0, 1) : actual;
        assert.equal(JSON.stringify(compared) === JSON.stringify(measured), !expected.open,
            'Review measured divergence explicitly');
        assert.ok(result.rootAnalysis.semanticContext);
        checkContext(result.rootAnalysis.semanticContext, uri, expected);
        const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
        assert.ok(restored.rootAnalysis.semanticContext);
        checkContext(restored.rootAnalysis.semanticContext, uri, expected);
        assert.deepEqual([...restored.problems].filter(p => p.severity === Severity.Error)
            .map(p => line(p.location, uri)).sort((a,b) => a-b), actual);
    });
}

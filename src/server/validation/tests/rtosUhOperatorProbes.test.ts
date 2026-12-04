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
import { SemanticDiagnosticCode as Code, SemanticDiagnosticSeverity } from '../../semantic/semanticDiagnostic';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { Validator } from '../validator';
import { assertRound11Listing } from './rtosUhProbeListing';

// Original compiler results from 03.12.2026 are now available. The binding
// expectations below describe the current LSP baseline (including known discrepancies),
// NOT compiler-proven binding choices. See the measured table and explicit
// discrepancy list. Correct these expectations together with each rule fix.
const folder = join(__dirname, 'fixtures', 'rtosUhCompilerProbes', 'OPERATOR11');
const logger = { info() {}, warn() {}, error() {} };
const operand = Code.InvalidExpressionOperands;
const assignment = Code.InvalidAssignmentValueType;

interface Expected {
    readonly declarations: number;
    /** [source line of application, ordinal of declaration in source order] */
    readonly bindings: readonly (readonly [number, number])[];
    /** Zero-based application ordinals (source order) with a rejected transfer. */
    readonly rejected?: readonly number[];
    /** Primary error; additional independent application errors are retained. */
    readonly error?: readonly [number, Code | 'Unexpected token in assignment.'];
    readonly additionalError?: readonly [number, Code | 'Unexpected token in assignment.'];
}
const cases: Readonly<Record<string, Expected>> = {
    O00: { declarations: 1, bindings: [[15, 1]] }, // control
    O01: { declarations: 2, bindings: [[19, 2]] }, // exact FIXED(15)
    O02: { declarations: 2, bindings: [[19, 1]] }, // exact FIXED(31)
    O03: { declarations: 2, bindings: [[19, 1]] }, // reverse declaration order
    O04: { declarations: 2, bindings: [[18, 2]] }, // default literal precision
    O05: { declarations: 2, bindings: [[18, 1]] }, // explicit literal precision
    O06: { declarations: 1, bindings: [], error: [16, operand] }, // different FIXED classes
    O07: { declarations: 1, bindings: [], error: [16, operand] }, // narrowing
    O08: { declarations: 2, bindings: [[19, 1]] }, // only matching FIXED class
    O09: { declarations: 2, bindings: [], error: [19, operand] }, // neither STRUCT origin nor FIXED class matches
    O10: { declarations: 1, bindings: [] }, // intrinsic precedence
    O11: { declarations: 1, bindings: [], error: [17, assignment] }, // result does not choose overload
    O12: { declarations: 1, bindings: [], error: [16, operand] }, // nominal distinction
    O13: { declarations: 1, bindings: [[16, 1]] }, // alias of the same STRUCT origin
    O14: { declarations: 2, bindings: [[20, 1]], error: [20, assignment] }, // earlier declaration, not alias spelling
    O15: { declarations: 2, bindings: [] }, // no duplicate declaration check yet
    O16: { declarations: 2, bindings: [[18, 1]] }, // first of identical operand signatures
    O17: { declarations: 2, bindings: [[18, 1]] }, // result type does not influence selection
    O18: { declarations: 1, bindings: [[15, 1]] }, // writable IDENT control
    O19: { rejected: [0], declarations: 1, bindings: [[15, 1]], error: [15, Code.InvalidIdentificationArgument] }, // INV actual
    O20: { declarations: 2, bindings: [[18, 1], [18, 2], [18, 1]] }, // both temporary structures
    O21: { rejected: [1], declarations: 2, bindings: [[18, 1], [18, 2]], error: [18, Code.InvalidIdentificationArgument] }, // writable temporary
    O22: { declarations: 2, bindings: [[18, 2], [18, 1]] }, // scalar temporary
    O23: { declarations: 1, bindings: [[18, 1]] }, // PROC temporary
    O24: { declarations: 1, bindings: [[17, 1]], error: [17, Code.InvalidIdentificationArgument] }, // PROC formal
    O25: { declarations: 1, bindings: [[17, 1]] }, // REF IDENT
    O26: { declarations: 1, bindings: [], error: [12, operand] }, // forward use
    O27: { declarations: 1, bindings: [[10, 1]] }, // self-reference (compile only)
    O28: { declarations: 0, bindings: [], error: [9, Code.UnsupportedOperatorDeclaration], additionalError: [15, operand] }, // unsupported unary minus
    O29: { declarations: 1, bindings: [[15, 1]] }, // exact comparison spelling
    O30: { declarations: 1, bindings: [[15, 1]] }, // NE matches /= (measured)
    O31: { declarations: 0, bindings: [], error: [9, Code.UnsupportedOperatorDeclaration], additionalError: [15, 'Unexpected token in assignment.'] }, // unsupported named declaration
    O32: { declarations: 0, bindings: [], error: [9, Code.UnsupportedOperatorDeclaration], additionalError: [15, 'Unexpected token in assignment.'] }, // unsupported named declaration
    O33: { rejected: [0], declarations: 2, bindings: [[18, 1]], error: [18, Code.InvalidIdentificationArgument] }, // selected IDENT rejects literal
    O34: { rejected: [0], declarations: 2, bindings: [[17, 1]], error: [17, Code.InvalidIdentificationArgument] }, // selected mutable IDENT rejects INV
    O35: { declarations: 2, bindings: [], error: [19, operand] } // FLOAT -> FIXED not implicit
};

// Observed ERROR marker lines in the LP, including the primary marker and
// recovery markers of aborted compilations. These are not LSP expectations.
const compilerErrors: Readonly<Record<string, readonly number[]>> = {
    O06: [16], O07: [16], O09: [19], O11: [17], O12: [16], O14: [20],
    O19: [15], O21: [18], O24: [17], O26: [12],
    O28: [9, 10, 11, 12, 15, 16], O31: [9, 10, 11, 12, 15, 16],
    O32: [9, 10, 11, 12, 15, 16], O33: [18], O34: [17], O35: [19]
};
const aborted = new Set(['O28', 'O31', 'O32']);
// Open error-line divergences, NOT approved differences. Remove an entry when its
// compiler rule and corresponding binding/diagnostic expectations are fixed.
const openDifferences: Readonly<Record<string, string>> = {
};

function original(location: Location | undefined, uri: string): Location {
    assert.ok(location);
    const result = mapToOriginalLocation(location);
    assert.equal(result.source.uri, uri);
    return result;
}
function line(location: Location | undefined, uri: string): number {
    const loc = original(location, uri);
    return loc.source.text.slice(0, loc.span.start).split(/\r\n|\r|\n/).length;
}
function checkBindings(context: SemanticContext, uri: string, expected: Expected): void {
    const index = context.operators;
    const declarations = [...index.declarations.keys()].sort((a, b) =>
        original(a.location, uri).span.start - original(b.location, uri).span.start);
    assert.equal(declarations.length, expected.declarations);
    const sites = [...index.bindings].sort(([a], [b]) =>
        original(a.location, uri).span.start - original(b.location, uri).span.start);
    assert.deepEqual(sites.map(([site, declaration]) => [line(site.location, uri), declarations.indexOf(declaration) + 1]), expected.bindings);
    assert.equal(context.calls.model.calls.filter(call => call.form === 'operator' && call.target.kind === 'static').length, sites.length);
    for (const [ordinal, [site, declaration]] of sites.entries()) {
        assert.equal(index.lookup(site), index.declarations.get(declaration));
        const call = context.calls.atSite(site);
        assert.ok(call);
        assert.equal(call.form, 'operator');
        assert.deepEqual(call.target, {kind: 'static', declaration});
        assert.equal(call.validation, expected.rejected?.includes(ordinal) ? 'notAccepted' : 'accepted');
        assert.ok(context.calls.incoming(declaration).includes(call));
        if (call.caller) assert.ok(context.calls.outgoing(call.caller).includes(call));
        assert.ok(index.occurrences.find(group => group.declaration === declaration)?.references.includes(site));
    }
}

test('RTOS-UH OPERATOR11: complete original source/listing pairs and RUNTEST', () => {
    const names = Object.keys(cases);
    for (const extension of ['.P', '.LP']) {
        assert.deepEqual(readdirSync(folder).filter(name => name.endsWith(extension)).sort(), names.map(id => id + extension));
    }
    for (const id of [...Object.keys(compilerErrors), ...Object.keys(openDifferences), ...aborted]) assert.ok(names.includes(id));
    const script = readFileSync(join(folder, 'RUNTEST'), 'ascii');
    assert.deepEqual([...script.matchAll(/^FOR PROBE IN -W ([^\r\n]+)$/gm)].flatMap(match => match[1]!.split(' ')), names);
    assert.match(script, /P SI=\$PROBE\.P LO=\$PROBE\.LP CO=NO/);
});

const usageWarnings = new Set([Code.UnusedSymbol, Code.ReadButNeverWritten, Code.WrittenButNeverRead]);
for (const [id, expected] of Object.entries(cases)) {
    test(`RTOS-UH OPERATOR11/${id}: ${openDifferences[id] ? 'OPEN: ' + openDifferences[id] : 'measured error lines and current LSP bindings'}`, async () => {
        const filename = join(folder, id + '.P');
        const uri = pathToFileURL(filename).href;
        const text = readFileSync(filename, 'ascii');
        const listingText = readFileSync(join(folder, id + '.LP'), 'latin1');
        const listing = assertRound11Listing(text, listingText);
        assert.equal(listing.aborted, aborted.has(id));
        assert.deepEqual(listing.errorLines, compilerErrors[id] ?? []);
        if (id === 'O28') assert.match(listingText, /\/Syntax violation\//);
        if (id === 'O31' || id === 'O32') assert.match(listingText, /\/Not\(yet\)Implemented\//);
        const result = await new Validator(logger).analyze(
            { uri, getText: () => text } as Parameters<Validator['analyze']>[0],
            { ...defaultSettings, compilerFamily: 'powerpc', macros: {} },
            { resolveInclude() { assert.fail('Unexpected include'); } });
        const context = result.rootAnalysis.semanticContext;
        assert.ok(context);
        const actualErrors = [...result.problems].filter(p => p.severity === Severity.Error);
        // For aborted compilations only the primary error location is a
        // comparison target; the original compiler's cascades are not.
        const measuredLines = listing.aborted ? listing.errorLines.slice(0, 1) : listing.errorLines;
        const actualLines = actualErrors.map(p => line(p.location, uri)).sort((a,b) => a-b);
        const comparedLines = listing.aborted ? actualLines.slice(0, 1) : actualLines;
        const matches = JSON.stringify(comparedLines) === JSON.stringify(measuredLines);
        assert.equal(matches, !Object.hasOwn(openDifferences, id), 'Review measured divergence explicitly');
        const expectedErrors = [expected.error, expected.additionalError].filter(e => e !== undefined);
        const semanticErrors = context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error);
        assert.deepEqual(actualLines, expectedErrors.map(e => e[0]).sort((a,b)=>a-b), actualErrors.map(p => p.message).join('\n'));
        const syntaxErrors = expectedErrors.filter(e => e[1] === 'Unexpected token in assignment.');
        for (const [sourceLine, message] of syntaxErrors) {
            assert.ok(actualErrors.some(p => line(p.location, uri) === sourceLine && p.message === message));
        }
        assert.deepEqual(semanticErrors.map(d => [line(d.location, uri), d.code]),
            expectedErrors.filter(e => e[1] !== 'Unexpected token in assignment.'));
        assert.deepEqual(context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Warning && !usageWarnings.has(d.code)), []);
        checkBindings(context, uri, expected);
        // Binding identity must also be preserved through the actual worker protocol.
        const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
        assert.ok(restored.rootAnalysis.semanticContext);
        checkBindings(restored.rootAnalysis.semanticContext, uri, expected);
    });
}

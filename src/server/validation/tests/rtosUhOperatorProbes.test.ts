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

// Round 11 is a pending experiment, NOT an original-compiler oracle.
// These are explicit expectations of the provisional V0.5.2 resolver.
// Review each measured LP before moving the round into the oracle suite.
const folder = join(__dirname, 'fixtures', 'rtosUhCompilerProbes', 'OPERATOR11');
const logger = { info() {}, warn() {}, error() {} };
const operand = Code.InvalidExpressionOperands;
const ambiguous = Code.AmbiguousOperator;
const assignment = Code.InvalidAssignmentValueType;

interface Expected {
    readonly declarations: number;
    /** [source line of application, ordinal of declaration in source order] */
    readonly bindings: readonly (readonly [number, number])[];
    /** At most one primary error per current probe. Syntax errors use text. */
    readonly error?: readonly [number, Code | 'Unexpected token in assignment.'];
}
const cases: Readonly<Record<string, Expected>> = {
    O00: { declarations: 1, bindings: [[15, 1]] }, // control
    O01: { declarations: 2, bindings: [[19, 2]] }, // exact FIXED(15)
    O02: { declarations: 2, bindings: [[19, 1]] }, // exact FIXED(31)
    O03: { declarations: 2, bindings: [[19, 1]] }, // reverse declaration order
    O04: { declarations: 2, bindings: [[18, 2]] }, // default literal precision
    O05: { declarations: 2, bindings: [[18, 1]] }, // explicit literal precision
    O06: { declarations: 1, bindings: [[16, 1]] }, // widening
    O07: { declarations: 1, bindings: [], error: [16, operand] }, // narrowing
    O08: { declarations: 2, bindings: [], error: [19, ambiguous] }, // equal conversion ranks
    O09: { declarations: 2, bindings: [], error: [19, ambiguous] }, // incomparable ranks
    O10: { declarations: 1, bindings: [] }, // intrinsic precedence
    O11: { declarations: 1, bindings: [], error: [17, assignment] }, // result does not choose overload
    O12: { declarations: 1, bindings: [], error: [16, operand] }, // nominal distinction
    O13: { declarations: 1, bindings: [], error: [16, operand] }, // alias of a named structure: provisional
    O14: { declarations: 2, bindings: [[20, 2]] }, // exact scalar alias
    O15: { declarations: 2, bindings: [] }, // no duplicate declaration check yet
    O16: { declarations: 2, bindings: [], error: [18, ambiguous] }, // duplicate used
    O17: { declarations: 2, bindings: [], error: [18, ambiguous] }, // result type alone cannot rank
    O18: { declarations: 1, bindings: [[15, 1]] }, // writable IDENT control
    O19: { declarations: 1, bindings: [], error: [15, operand] }, // INV actual
    O20: { declarations: 2, bindings: [[18, 1], [18, 2], [18, 1]] }, // both temporary structures
    O21: { declarations: 2, bindings: [[18, 1]], error: [18, operand] }, // writable temporary
    O22: { declarations: 2, bindings: [[18, 1]], error: [18, operand] }, // scalar temporary
    O23: { declarations: 1, bindings: [], error: [18, operand] }, // PROC temporary
    O24: { declarations: 1, bindings: [[17, 1]], error: [17, Code.InvalidIdentificationArgument] }, // PROC formal
    O25: { declarations: 1, bindings: [[17, 1]] }, // REF IDENT
    O26: { declarations: 1, bindings: [], error: [12, operand] }, // forward use
    O27: { declarations: 1, bindings: [[10, 1]] }, // self-reference (compile only)
    O28: { declarations: 1, bindings: [[15, 1]] }, // monadic
    O29: { declarations: 1, bindings: [[15, 1]] }, // exact comparison spelling
    O30: { declarations: 1, bindings: [], error: [15, operand] }, // comparison alias not unified yet
    O31: { declarations: 1, bindings: [], error: [15, 'Unexpected token in assignment.'] }, // named infix not parsed yet
    O32: { declarations: 1, bindings: [], error: [15, 'Unexpected token in assignment.'] }, // named prefix not parsed yet
    O33: { declarations: 2, bindings: [[18, 2]] }, // inapplicable exact IDENT
    O34: { declarations: 2, bindings: [[17, 2]] }, // writable candidate rejected
    O35: { declarations: 2, bindings: [], error: [19, operand] } // FLOAT -> FIXED not implicit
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
    for (const [site, declaration] of sites) {
        assert.equal(index.lookup(site), index.declarations.get(declaration));
        assert.ok(index.occurrences.find(group => group.declaration === declaration)?.references.includes(site));
    }
}

test('RTOS-UH pending OPERATOR11: all sources and RUNTEST entries accounted for', () => {
    const names = Object.keys(cases);
    assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.P')).sort(), names.map(id => id + '.P'));
    const script = readFileSync(join(folder, 'RUNTEST'), 'ascii');
    assert.deepEqual([...script.matchAll(/^FOR PROBE IN -W ([^\r\n]+)$/gm)].flatMap(match => match[1]!.split(' ')), names);
    assert.match(script, /P SI=\$PROBE\.P LO=\$PROBE\.LP CO=NO/);
});

const usageWarnings = new Set([Code.UnusedSymbol, Code.ReadButNeverWritten, Code.WrittenButNeverRead]);
for (const [id, expected] of Object.entries(cases)) {
    test(`RTOS-UH pending OPERATOR11/${id}: provisional LSP behavior (not measured)`, async () => {
        const filename = join(folder, id + '.P');
        const uri = pathToFileURL(filename).href;
        const text = readFileSync(filename, 'ascii');
        const result = await new Validator(logger).analyze(
            { uri, getText: () => text } as Parameters<Validator['analyze']>[0],
            { ...defaultSettings, compilerFamily: 'powerpc', macros: {} },
            { resolveInclude() { assert.fail('Unexpected include'); } });
        const context = result.rootAnalysis.semanticContext;
        assert.ok(context);
        const actualErrors = [...result.problems].filter(p => p.severity === Severity.Error);
        const semanticErrors = context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error);
        assert.deepEqual(actualErrors.map(p => line(p.location, uri)), expected.error ? [expected.error[0]] : [], actualErrors.map(p => p.message).join('\n'));
        if (expected.error?.[1] === 'Unexpected token in assignment.') {
            assert.deepEqual(actualErrors.map(p => p.message), [expected.error[1]]);
            assert.deepEqual(semanticErrors, []);
        } else {
            assert.deepEqual(semanticErrors.map(d => [line(d.location, uri), d.code]), expected.error ? [expected.error] : []);
        }
        assert.deepEqual(context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Warning && !usageWarnings.has(d.code)), []);
        checkBindings(context, uri, expected);
        // Binding identity must also be preserved through the actual worker protocol.
        const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
        assert.ok(restored.rootAnalysis.semanticContext);
        checkBindings(restored.rootAnalysis.semanticContext, uri, expected);
    });
}

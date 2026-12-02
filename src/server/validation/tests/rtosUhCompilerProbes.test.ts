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
import type { IncludeSourceResolver } from '../../preproc/includeSourceResolver';
import { SemanticConstantKind } from '../../semantic/semanticConstantValue';
import { SemanticDiagnosticCode as Code, SemanticDiagnosticSeverity } from '../../semantic/semanticDiagnostic';
import type { SemanticContext } from '../../semantic/semanticContext';
import { defaultSettings } from '../../settings/pearlSettings';
import type { Logger } from '../../utility/logging/logger';
import { Validator } from '../validator';

const logger: Logger = { info() {}, warn() {}, error() {} };
const root = join(__dirname, 'fixtures', 'rtosUhCompilerProbes');
const rounds = [
    ['PREPROC5', 'I', 3], ['PREPROC6', 'J', 4], ['PREPROC7', 'K', 20],
    ['PREPROC8', 'L', 29], ['PREPROZ9', 'M', 34], ['PREPROZ10', 'N', 10]
] as const;

// The listings, not the provisional README predictions, are the compiler oracle.
interface Listing {
    readonly errorLines: readonly number[];
    readonly warningLines: readonly number[];
    readonly aborted: boolean;
}

function readListing(text: string): Listing {
    assert.match(text, /PowerPC-RTOS-PEARL90-16\.7-M/);
    let sourceLine: number | undefined;
    const errorLines: number[] = [];
    const warningLines: number[] = [];
    for (const line of text.split(/\r\n|\r|\n/)) {
        const source = /^=\s*(\d+)\s/.exec(line);
        if (source) sourceLine = Number(source[1]);
        if (/<ERROR>|<WARNING>/.test(line)) {
            assert.notEqual(sourceLine, undefined, 'Diagnostic without source line');
            (line.includes('<ERROR>') ? errorLines : warningLines).push(sourceLine!);
        }
    }
    const summary = /\b(\d+)\s+ERRORS?\./.exec(text);
    const aborted = /Premature end of input-file:ABORTED/.test(text);
    if (aborted) {
        assert.equal(summary, null);
        assert.ok(errorLines.length > 0);
    } else {
        assert.ok(summary, 'Missing compiler summary');
        assert.equal(errorLines.length, Number(summary[1]), 'Listing and summary disagree');
    }
    return { errorLines, warningLines, aborted };
}

// An explicit list, never a general tolerance for a different error count.
const abortedHeaders = new Set(['K12', 'K13', 'K14', 'K16', 'K18', 'K19', 'L23']);
const expectedSemanticErrors = new Map<string, Code>();
function errors(code: Code, ids: string): void {
    for (const id of ids.split(' ')) expectedSemanticErrors.set(id, code);
}
errors(Code.DuplicateDeclaration, 'I02');
errors(Code.InvalidAssignmentValueType, 'K03 K05 K06 K07 K09 K11 L02 L04 L08 L09 L10 L11 L12 L13 L14 L15 L16');
errors(Code.InvariantReferenceResult, [...abortedHeaders].join(' '));
errors(Code.InvalidReturnType, 'K15 K17 L19 L21 L22');
errors(Code.ProtectedReferenceVariableTransfer, 'L18');
errors(Code.InvalidCallArgumentType, 'L24 L25 M31 M32');
errors(Code.AssignmentToInvariant, 'L27');
errors(Code.InvalidIdentificationArgument, 'M05 M06 M17 M33');

// Deliberate LSP warnings, independent of the RTOS-UH listing.
const expectedWarnings = new Map<string, readonly Code[]>([
    ['I01', [Code.MissingProcessorSetting, Code.MissingScModuleSize]],
    ['I02', [Code.MissingProcessorSetting, Code.MissingScModuleSize]],
    ['L05', [Code.ReferenceComponentProtectionLoss]],
    ['L07', [Code.ReferenceComponentProtectionLoss]],
    ['L20', [Code.ReferenceComponentProtectionLoss]],
    ['L26', [Code.ReferenceTargetProtectionLoss]],
    ['L28', [Code.ReferenceComponentProtectionLoss]],
    ['M01', [Code.ReferenceVariableProtectionLoss]],
    ['M03', [Code.ReferenceVariableProtectionLoss]],
    ['M04', [Code.ReferenceVariableProtectionLoss]],
    ['M16', [Code.NilIdentificationArgument]],
    ['M23', [Code.RedundantCaseSelection]],
    ['M24', [Code.RedundantCaseSelection]],
    ['M25', [Code.OverlappingCaseAlternative]],
    ['M26', [Code.OverlappingCaseAlternative]],
    ['M27', [Code.RedundantCaseSelection]],
    ['M28', [Code.OverlappingCaseAlternative]],
    ['M30', [Code.MutableReferenceToCharacterLiteral]]
]);
const usageWarnings = new Set([Code.UnusedSymbol, Code.ReadButNeverWritten, Code.WrittenButNeverRead]);

function sourceLine(location: Location, uri: string): number {
    const original = mapToOriginalLocation(location);
    assert.equal(original.source.uri, uri, 'Diagnostic must originate in the probe');
    return original.source.text.slice(0, original.span.start).split(/\r\n|\r|\n/).length;
}

function assertConstants(context: SemanticContext, id: string): void {
    const constants = new Map([...context.namedConstantValues].map(([symbol, value]) => [symbol.name.value, value]));
    const fixed = (name: string, value: bigint) => assert.deepEqual(constants.get(name), {
        kind: SemanticConstantKind.Fixed, value
    }, name);
    const absent = (...names: string[]) => names.forEach(name => assert.equal(constants.has(name), false, name));
    switch (id) {
        case 'I00':
            fixed('P_PPC', 1n); fixed('RHasPPC', 1n); fixed('RValueOne', 1n); fixed('CopyPPC', 1n);
            absent('P_68K', 'Copy68K', 'RHas68K', 'RValueZero', 'ROtherValue'); break;
        case 'J00': case 'J02': case 'J03':
            fixed('Kept', 7n); fixed('Result', 7n); absent('Dead'); break;
        case 'N00': fixed('FromOn', 1n); fixed('FromAlias', 1n); break;
        case 'N01': fixed('R1', 1n); fixed('R3', 1n); fixed('R4', 1n); absent('R2', 'R5', 'R6'); break;
        case 'N02': fixed('R1', 1n); fixed('R2', 1n); absent('R3', 'R4'); break;
        case 'N03': absent('R1', 'R2', 'R3', 'R4', 'PlusActive', 'MinusActive', 'SpaceActive', 'OtherSpaceActive'); break;
        case 'N07': fixed('Flag', 1n); fixed('Second', 2n); fixed('SecondActive', 1n); break;
        case 'N08': absent('Choice', 'ChoiceActive'); break;
        case 'N09': absent('IncludedFlag', 'IncludeActive'); break;
    }
}

for (const [directory, prefix, count] of rounds) {
    const folder = join(root, directory);
    const ids = Array.from({ length: count }, (_, i) => prefix + String(i).padStart(2, '0'));
    test(`RTOS-UH ${directory}: complete source/listing pairs`, () => {
        const files = readdirSync(folder);
        assert.deepEqual(files.filter(file => file.endsWith('.INC')).sort(), directory === 'PREPROZ10' ? ['SWITCH.INC'] : []);
        for (const extension of ['.P', '.LP']) {
            assert.deepEqual(files.filter(file => file.endsWith(extension)).sort(), ids.map(id => id + extension));
        }
    });
    for (const id of ids) {
        test(`RTOS-UH ${directory}/${id}: original compiler probe`, async () => {
            const listing = readListing(readFileSync(join(folder, id + '.LP'), 'latin1'));
            assert.equal(listing.aborted, abortedHeaders.has(id));
            assert.deepEqual(listing.warningLines, [], 'New compiler warning requires review');
            if (id === 'J01') assert.deepEqual(listing.errorLines, [11, 14]);
            if (id === 'M30') assert.deepEqual(listing.errorLines, [12]);
            if (listing.aborted) {
                const first = listing.errorLines[0]!;
                assert.deepEqual(listing.errorLines, [first, first + 1, first + 2]);
            }
            const text = readFileSync(join(folder, id + '.P'), 'utf8');
            const uri = pathToFileURL(join(folder, id + '.P')).href;
            const requestedIncludes: string[] = [];
            // No workspace, network, or filesystem fallback outside the fixture.
            const includes = new Map(readdirSync(folder).filter(file => file.endsWith('.INC')).map(file => [file, {
                uri: pathToFileURL(join(folder, file)).href,
                getText: () => readFileSync(join(folder, file), 'utf8')
            }]));
            const resolver: IncludeSourceResolver = {
                resolveInclude(_from, path) {
                    requestedIncludes.push(path);
                    return includes.get(path) ?? null;
                }
            };
            const result = await new Validator(logger).analyze(
                { uri, getText: () => text } as Parameters<Validator['analyze']>[0],
                { ...defaultSettings, compilerFamily: 'powerpc', macros: {} }, resolver);
            const context = result.rootAnalysis.semanticContext;
            assert.ok(context);
            const actualErrors = [...result.problems].filter(p => p.severity === Severity.Error);
            // J01: report both unmatched directives, not just the final FIN.
            // M30: conflicting Regression24/RTOS-UH evidence, see package 02.
            // Aborted REF INV result: retain primary error, avoid cascades.
            const expectedLines = id === 'J01' ? [11, 12, 14] : id === 'M30' ? []
                : listing.aborted ? listing.errorLines.slice(0, 1) : listing.errorLines;
            assert.deepEqual(actualErrors.map(p => sourceLine(p.location, uri)).sort((a, b) => a - b),
                [...expectedLines].sort((a, b) => a - b), actualErrors.map(p => p.message).join('\n'));
            const code = expectedSemanticErrors.get(id);
            assert.deepEqual(context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error).map(d => d.code),
                code === undefined ? [] : [code]);
            assert.deepEqual(context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Warning && !usageWarnings.has(d.code))
                .map(d => d.code).sort(), [...(expectedWarnings.get(id) ?? [])].sort());
            // Warnings must survive the production Validator, not only its semantic pass.
            for (const warning of context.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Warning && !usageWarnings.has(d.code))) {
                const line = sourceLine(warning.location, uri);
                assert.ok([...result.problems].some(p => p.severity === Severity.Warning && p.message === warning.message && sourceLine(p.location, uri) === line), warning.message);
            }
            if (id === 'J01') assert.deepEqual(actualErrors.map(p => p.message), [
                "Unsupported PROBLEM declaration '*'.",
                '#ELSE without matching #IF/#IFDEF/#IFUDEF.',
                '#FIN without matching #IF/#IFDEF/#IFUDEF.'
            ]);
            if (id === 'N08' || id === 'N09') assert.deepEqual(actualErrors.map(p => p.message), [
                'Compiler directive in switched-comment payload is not allowed.'
            ]);
            assert.deepEqual(requestedIncludes, []);
            assertConstants(context, id);
        });
    }
}

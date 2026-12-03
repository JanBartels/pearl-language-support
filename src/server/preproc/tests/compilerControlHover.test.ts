// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { CompilerControlLookup } from '../compilerControlLookup';
import { compilerMacroDocumentation } from '../../documentation/compilerMacroDocumentation';
import { CompilerControlDocumentationProvider } from '../../documentation/compilerControlDocumentationProvider';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import type { SourceOffset } from '../../core/sourceOffset';
import type { AnalysisResult } from '../../validation/analysisResult';

const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///project/main.P';
const header = 'P=MPC603; SC=2000; MODULE M; PROBLEM;\n';
async function analyze(text: string, files: Record<string, string> = {}) {
    const resolver = { resolveInclude(from: string, path: string) {
        const body = files[path];
        return body === undefined ? null : { uri: new URL(path, from).href, getText: () => body };
    }};
    return new Validator(logger).analyze({uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings, resolver);
}
function hover(result: AnalysisResult, position: SourceOffset): string | undefined {
    const found = CompilerControlLookup.lookup(result.rootAnalysis.compilerControls, position);
    return found && CompilerControlDocumentationProvider.getDocumentation(found);
}

test('compiler conditional hover uses stored evaluation for IF, arguments, ELSE and FIN', async () => {
    const text = header + '#DEFINE Flag = 0;\n#IF Flag > 0;\nDCL Dead FIXED;\n#ELSE;\nDCL Live FIXED;\n#FIN;\n#IFDEF Flag;\n#FIN;\n#IFUDEF Missing;\n#FIN;\nMODEND;';
    const result = await analyze(text);
    assert.equal(result.hasErrors(), false);
    const at = (needle: string, delta = 0) => hover(result, {uri, offset: text.indexOf(needle) + delta});
    assert.match(at('#IF Flag')!, /Condition not satisfied/);
    assert.match(at('Flag >')!, /#IF Flag > 0/);
    assert.match(at('#ELSE')!, /ELSE branch is active/);
    assert.match(at('#FIN')!, /Condition not satisfied/);
    assert.match(at('#IFDEF')!, /Condition satisfied/);
    assert.match(at('Missing')!, /Condition satisfied/);
    assert.equal(at('#IF Flag', 3), undefined); // whitespace
    assert.equal(at('#IF Flag', 12), undefined); // semicolon
    assert.equal(at('DCL Live'), undefined);
});

test('skipped, erroneous and unclosed conditions are not reported as successfully evaluated', async () => {
    const text = header + '#IF 0;\n#IF Unknown;\n#ELSE;\n#FIN;\n#FIN;\n#IF Unknown;\nDCL Live FIXED;\n';
    const result = await analyze(text);
    const first = text.indexOf('#IF Unknown');
    const last = text.lastIndexOf('#IF Unknown');
    assert.match(hover(result, {uri, offset:first})!, /Condition not evaluated/);
    assert.match(hover(result, {uri, offset:text.indexOf('#ELSE')})!, /ELSE branch is inactive/);
    const error = hover(result, {uri, offset:last})!;
    assert.match(error, /Condition could not be evaluated/);
    assert.match(error, /first branch is treated as active/);
    assert.match(error, /no closing `#FIN`/);
    assert.doesNotMatch(error, /Condition satisfied/);
});

test('switched comment hover describes enabled, disabled and unavailable switches only on the prefix', async () => {
    const text = header + '#DEFINE On = 1;\n#DEFINE Off = 0;\nDCL Wide INV FIXED(31) INIT(1), Var FIXED;\n!:On DCL A FIXED;\n!:Off ignored\n!:Missing ignored\n!:Wide ignored\n!:Var ignored\n#IF 0;\n!:On ignored\n#FIN;\nMODEND;';
    const result = await analyze(text);
    const at = (needle: string, delta = 0) => hover(result, {uri, offset:text.indexOf(needle) + delta});
    assert.match(at('!:On', 2)!, /rest of the line is active/);
    assert.match(at('!:Off')!, /Condition not satisfied/);
    assert.match(at('!:Missing')!, /not defined/);
    assert.match(at('!:Wide')!, /16-bit constant type/);
    assert.match(at('!:Var')!, /not a named constant/);
    assert.equal(at('ignored'), undefined);
    assert.equal(hover(result,{uri,offset:text.lastIndexOf('!:On')}), undefined);
});

test('repeated include executions preserve conditional and switch hover after structured clone', async () => {
    const text = header + 'P: PROC;\nDCL Flag INV FIXED INIT(0);\n#include "Shared.INC"\nEND;\nQ: PROC;\nDCL Flag INV FIXED INIT(1);\n#INCLUDE Shared.INC;\nEND;\nMODEND;';
    const shared = '#IF Flag;\nDCL A FIXED;\n#ELSE;\nDCL B FIXED;\n#FIN;\n!:Flag DCL C FIXED;\n';
    const original = await analyze(text, {'Shared.INC': shared});
    assert.equal(original.hasErrors(), false);
    const wire = encodeAnalysisResult(original);
    const result = decodeAnalysisResult(structuredClone(wire));
    assert.deepEqual(encodeAnalysisResult(result), wire);
    const [first, second] = result.includeOccurrences;
    assert.ok(first && second);
    const at = (offset: number, occurrence: typeof first) => hover(result, {uri: occurrence.sourceUri, offset,
        occurrenceSpan: occurrence.expandedSpan, ...(occurrence.source ? {occurrenceSource: occurrence.source} : {})});
    for (const token of ['#IF', 'Flag', '#ELSE', '#FIN', '!:Flag']) {
        const offset = shared.indexOf(token);
        assert.match(at(offset, first)!, /Condition not satisfied/);
        assert.match(at(offset, second)!, /Condition satisfied/);
        assert.equal(hover(result, {uri:first.sourceUri,offset}), undefined);
    }
});

test('condition opening and closing may be in different physical files', async () => {
    const text = header + '#INCLUDE Start.INC;\nDCL Dead FIXED;\n#ELSE;\nDCL Live FIXED;\n#FIN;\nMODEND;';
    const result = decodeAnalysisResult(encodeAnalysisResult(await analyze(text, {'Start.INC':'#IF 0;\n'})));
    assert.equal(result.hasErrors(), false);
    const occurrence = result.includeOccurrences[0]!;
    assert.match(hover(result, {uri:occurrence.sourceUri, offset:1, occurrenceSpan:occurrence.expandedSpan})!, /Condition not satisfied/);
    assert.match(hover(result, {uri, offset:text.indexOf('#FIN')})!, /#IF 0/);
});

test('generated macro arguments keep macro hover and supplement it with the effective compiler result', async () => {
    const text = '#define FLAG "1"\n' + header + '#IF FLAG;\nDCL A FIXED;\n#FIN;\nMODEND;';
    const result = await analyze(text);
    assert.equal(result.hasErrors(),false);
    assert.match(hover(result,{uri,offset:text.indexOf('#IF')})!, /#IF 1/);
    const position = {uri,offset:text.indexOf('FLAG;')};
    const combined = compilerMacroDocumentation(result, position, false)!;
    assert.match(combined, /# Macro[\s\S]*#define FLAG[\s\S]*#IF 1[\s\S]*Condition satisfied/);
    assert.equal(compilerMacroDocumentation(result,{uri,offset:text.indexOf('FLAG')},false)?.includes('Condition'), false);
});


test('macro-created directive and multi-token condition have one effective hover after transport', async () => {
    const text = '#define OPEN "#IF Flag > 0;"\n' + header + '#DEFINE Flag = 1;\nOPEN\nDCL Live FIXED;\n#FIN;\nMODEND;';
    const result = await analyze(text);
    assert.equal(result.hasErrors(), false);
    const wire = encodeAnalysisResult(result);
    const restored = decodeAnalysisResult(structuredClone(wire));
    assert.deepEqual(encodeAnalysisResult(restored), wire);
    const position = {uri, offset:text.lastIndexOf('OPEN')};
    for (const r of [result, restored]) {
        const combined = compilerMacroDocumentation(r, position, false)!;
        assert.match(combined, /# Macro[\s\S]*#IF Flag > 0[\s\S]*Condition satisfied/);
        const match = CompilerControlLookup.lookup(r.rootAnalysis.compilerControls, position);
        assert.equal(match?.directive, 'opening');
        assert.ok(match!.control.opening.anchors.filter(a => a.contains(position)).length > 1);
    }
});

test('a single macro producing multiple control sites does not select an arbitrary compiler result', async () => {
    const text = '#define OPEN "#IF 1; #FIN;"\n' + header + 'OPEN\nMODEND;';
    const result = await analyze(text);
    assert.equal(result.hasErrors(), false);
    const position = {uri, offset:text.lastIndexOf('OPEN')};
    assert.equal(hover(result, position), undefined);
    const combined = compilerMacroDocumentation(result, position, false)!;
    assert.match(combined, /# Macro/);
    assert.doesNotMatch(combined, /Condition satisfied/);
});

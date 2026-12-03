// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { lookupBuiltin, RTOS_UH_BUILTINS } from '../../semantic/builtins/builtinCatalog';
import { builtinDocumentation } from '../builtinDocumentation';
import { formatBuiltinSignature, formatCallSignature } from '../callSignatureFormatting';
import { AstLookupResultDocumentationProvider } from '../astLookupResultDocumentationProvider';
import { createSignatureHelp } from '../../lsp/createSignatureHelp';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import type { CallSignatureInformation } from '../../semantic/callSignatureInformation';

test('all catalog documentation uses English display labels without exposing source metadata', () => {
    for (const builtin of RTOS_UH_BUILTINS) {
        const markdown = builtinDocumentation(builtin);
        assert.ok(markdown.startsWith(`# ${builtin.name}\n`));
        assert.ok(!markdown.includes(builtin.source));
        assert.doesNotMatch(markdown, /\b(?:Wert|Farbe|Objekt|Zeiger|Versatz|Typ von|beliebiger Typ|Quelle|Signatur)\b|[äöüÄÖÜß]/);
        for (const signature of builtin.signatures) {
            const info: CallSignatureInformation = { kind: 'builtin', name: builtin.name, builtin, signature };
            const formatted = formatCallSignature(info);
            assert.equal(formatted.label, formatBuiltinSignature(builtin, signature));
            assert.ok(markdown.includes(formatted.label));
            assert.equal(formatted.parameterRanges.length, signature.parameters.length + (signature.repeatedParameter ? 1 : 0));
            const parameters = [...signature.parameters, ...(signature.repeatedParameter ? [signature.repeatedParameter] : [])];
            formatted.parameterRanges.forEach(([start, end], i) => {
                const p = parameters[i]!;
                assert.ok(formatted.label.slice(start, end).startsWith(`${p.displayName ?? p.name} `));
                assert.equal(formatted.label.slice(start, end).includes(' IDENT'), p.byIdentification === true);
            });
        }
        assert.equal(markdown.includes('Requires FPU mode.'), builtin.availability === 'fpu');
    }
});

test('synthetic display names do not change diagnostic names or documented interface names', () => {
    const getpix = lookupBuiltin('GETPIX')!;
    assert.equal(getpix.signatures[0]!.parameters[2]!.name, 'Farbe');
    assert.match(builtinDocumentation(getpix), /Color FIXED\(15\) IDENT/);
    assert.match(builtinDocumentation(lookupBuiltin('SIN')!), /SIN\(Value FLOAT\(23\|55\)\) RETURNS\(type of Value\)/);
    assert.match(builtinDocumentation(lookupBuiltin('REFADD')!), /Pointer REF \(any type\) IDENT, Offset FIXED\(15\|31\)/);
    assert.match(builtinDocumentation(lookupBuiltin('WRITE')!), /Object ANY, Object ANY\.\.\./);
    assert.match(builtinDocumentation(lookupBuiltin('MID')!), /string CHAR\(\*\), anf FIXED\(15\|31\), end FIXED\(15\|31\)/);
    assert.match(builtinDocumentation(lookupBuiltin('NOW')!), /\*\*Declaration:\*\* `NOW: CLOCK`/);
    assert.doesNotMatch(builtinDocumentation(lookupBuiltin('NOW')!), /NOW\(\)/);
});

const uri = 'file:///hover-builtin.P';
const text = `MODULE M; PROBLEM;
DCL N FIXED; DCL F FLOAT; DCL T CLOCK;
Runner: TASK;
CALL GETPIX(1,2,N); GETPIX(1,2,N);
F = SIN(1.0); T = NOW;
END; MODEND;`;

test('real CALL and expression builtins share Signature Help labels before and after transport', async () => {
    const result = await new Validator({info() {},warn() {},error() {}}).analyze(
        {uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings,
        {resolveInclude: () => null});
    assert.equal(result.hasErrors(), false, [...result.problems].map(p=>p.message).join('\n'));
    let previous: string[] | undefined;
    for (const current of [result, decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)))]) {
        const analysis = current.rootAnalysis;
        const output: string[] = [];
        for (const start of [text.indexOf('GETPIX'), text.lastIndexOf('GETPIX'), text.indexOf('SIN'), text.indexOf('NOW')]) {
            const lookup = analysis.ast.lookupSourceValue({uri, offset: start});
            assert.ok(lookup);
            const hover = AstLookupResultDocumentationProvider.getDocumentation(lookup, analysis.semanticContext, analysis.callSignatures);
            assert.ok(hover);
            assert.doesNotMatch(hover, /RTOS-UH 5\.|\bQuelle\b/);
            output.push(hover);
            if (start === text.indexOf('NOW')) {
                assert.match(hover, /NOW: CLOCK/);
                continue;
            }
            const context = analysis.callSignatureHelp?.lookup({uri, offset: text.indexOf('(',start)+1});
            assert.ok(context);
            const label = createSignatureHelp(context).signatures[0]!.label;
            assert.ok(hover.includes(`\`${label}\``), hover);
        }
        assert.equal(output[0], output[1]);
        if (previous) assert.deepEqual(output, previous);
        previous = output;
    }
});

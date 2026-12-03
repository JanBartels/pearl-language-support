// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { AstLookupResultDocumentationProvider } from '../astLookupResultDocumentationProvider';
import { CompilerOptionDocumentationProvider } from '../compilerOptionDocumentProvider';
import { MacroDocumentationProvider } from '../macroDocumentationProvider';
import { PreprocessorConditionalBlockDocumentationProvider } from '../preprocessorConditionalBlockDocumentationProvider';
import { PreprocessorDirectiveKind } from '../../preproc/preprocessorConditionalLookupResult';
import { PreprocessorConditionalBlock } from '../../preproc/preprocessorConditionalBlock';
import { FileSource } from '../../source/fileSource';

const uri = 'file:///module-hover.P';
const text = `P=MPC603+FPU(8); SC=$6500,CODE=$100000,VAR=$200000;
MAXERR=10; SETLINE=1000,453;
MODE=CLOCK50,FULLCC,NOLSTOP,PAD,NOPAD,DEBUG;
MODULE Demo;
SYSTEM;
Screen: /A1/Dialog(AI=$3C,MB=$80) <->;
Port: BU(FF0F0006,8) <-;
Alarm: EV(ABCDEF12);
PROBLEM;
MODEND DEBUG;`;

test('MODULE, SYSTEM and compiler setting hovers preserve facts after transport', async () => {
    const result = await new Validator({info() {}, warn() {}, error() {}}).analyze(
        {uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings,
        {resolveInclude: () => null});
    const cases: [string, number, RegExp][] = [
        ['P=MPC', 0, /target processor/i], ['MPC603', 0, /PowerPC 603/],
        ['FPU(8)', 0, /0 to 32/], ['SC=', 0, /not before every program start/],
        ['$6500', 1, /hexadecimal/i], ['CODE=', 0, /EPROM/], ['VAR=', 0, /RAM/],
        ['MAXERR', 0, /eleventh compiler error/], ['SETLINE', 0, /Editor source positions are unaffected/],
        ['453', 0, /29999/], ['MODE=', 0, /Available modes/], ['CLOCK50', 0, /50 µs/],
        ['FULLCC', 0, /padded with spaces/], ['NOLSTOP', 0, /tracing/],
        [',PAD', 1, /relative offsets divisible by four/], ['NOPAD', 0, /unaffected/],
        ['MODULE Demo', 0, /Declares a PEARL module/], ['SYSTEM;', 0, /DATIONs and INTERRUPTs/],
        ['Screen:', 0, /ALPHIC system dation/], ['Port:', 0, /BASIC system dation/],
        ['Alarm:', 0, /system interrupt/], ['ABCDEF12', 0, /event mask/i],
        ['MODEND DEBUG', 7, /debug information/]
    ];
    const outputs = [result, decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)))].map(current => {
        const analysis = current.rootAnalysis;
        return cases.map(([fragment, delta, expected]) => {
            const lookup = analysis.ast.lookupSourceValue({uri, offset:text.indexOf(fragment)+delta});
            assert.ok(lookup, fragment);
            const hover = AstLookupResultDocumentationProvider.getDocumentation(lookup, analysis.semanticContext, analysis.callSignatures);
            assert.ok(hover, fragment);
            assert.match(hover, expected, fragment);
            assert.doesNotMatch(hover, /Handbuch|compiler listing\)|[äöüÄÖÜß]|\bund\b/);
            return hover;
        });
    });
    assert.deepEqual(outputs[0], outputs[1]);
});

test('compiler options have English descriptions with the actual sign and parameters', () => {
    const hover = (mode: boolean, option: string) => CompilerOptionDocumentationProvider.getDocumentation({mode, option});
    for (const letter of ['L','P','M','T','S']) {
        assert.match(hover(true, letter), /Enables/);
        assert.match(hover(false, letter), /Disables/);
    }
    for (const letter of ['N','F','D','G']) {
        assert.doesNotMatch(hover(true, letter), /Unknown/);
        assert.match(hover(false, letter), /Unknown compiler option/);
    }
    const g = hover(true, 'G');
    assert.match(g, /independent of `GLOBAL`/);
    assert.match(g, /before the first TASK/);
    assert.doesNotMatch(g, /GLOBAL.*required|Handbuch|5\.4\.6/);
    assert.match(hover(false, 'R=$FF'), /# Compiler option -R[\s\S]*`-R=\$FF`/);
    assert.match(hover(true, 'D=12'), /`\+D=12`/);
    assert.match(hover(true, 'M'), /MODE=NOLSTOP/);
});

test('macro and conditional hover preserve arbitrary replacement text as literal Markdown code', () => {
    const location = {source: new FileSource(uri, 'FLAG'), span:{start:0,end:4}};
    const definition = {name:'FLAG',replacement:'"Grüße ``` a_b"',location};
    const literal = '````pearl\n#define FLAG "Grüße ``` a_b"\n````';
    const macro = MacroDocumentationProvider.getDocumentation({definition,location});
    assert.ok(macro.includes(literal));
    const block = new PreprocessorConditionalBlock(true, 'FLAG', definition, location, location,
        location, location, true);
    for (const directive of [PreprocessorDirectiveKind.Ifdef, PreprocessorDirectiveKind.Else, PreprocessorDirectiveKind.Endif]) {
        const hover = PreprocessorConditionalBlockDocumentationProvider.getDocumentation({block,directive});
        assert.ok(hover.includes(literal));
        assert.match(hover, /Condition satisfied/);
        assert.doesNotMatch(hover, /\\`|\\_/);
    }
});

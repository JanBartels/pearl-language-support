// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { AstLookupResultDocumentationProvider } from '../astLookupResultDocumentationProvider';

const uri = 'file:///declaration-hover.P';
const text = `MODULE M; PROBLEM;
TYPE Count FIXED(31);
TYPE Pair STRUCT[Value Count];
DCL (First, Second) Count;
DCL Third Count;
DCL Target FIXED;
DCL Ptr REF FIXED INIT(Target);
DCL Limit INV FIXED INIT(32);
DCL Copy FIXED INIT(Limit);
SPC External ENTRY((Left, Right) INV FIXED IDENT, Device DATION INOUT ALPHIC IDENT) GLOBAL;
SPC F PROC(INV FIXED IDENT) RETURNS(FIXED);
DCL Func REF PROC(INV FIXED IDENT) RETURNS(FIXED) INIT(F);
F: PROC(A INV FIXED IDENT) RETURNS(FIXED); RETURN(A); END;
Worker: TASK; END;
MODEND;`;

async function checkHovers(check: (hover: (fragment: string, delta?: number, syntaxOnly?: boolean) => string) => void) {
    const result = await new Validator({info() {},warn() {},error() {}}).analyze(
        {uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings,
        {resolveInclude: () => null});
    assert.equal(result.hasErrors(), false, [...result.problems].map(p=>p.message).join('\n'));
    const outputs: string[][] = [];
    for (const current of [result, decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)))]) {
        const analysis = current.rootAnalysis;
        const collected: string[] = [];
        check((fragment, delta = 0, syntaxOnly = false) => {
            const offset = text.indexOf(fragment);
            assert.notEqual(offset, -1, fragment);
            const lookup = analysis.ast.lookupSourceValue({uri, offset: offset + delta});
            assert.ok(lookup, fragment);
            const markdown = AstLookupResultDocumentationProvider.getDocumentation(lookup,
                syntaxOnly ? undefined : analysis.semanticContext,
                syntaxOnly ? undefined : analysis.callSignatures);
            assert.ok(markdown, fragment);
            assert.doesNotMatch(markdown, /parenthesized identifier|without parentheses|resolved semantically|[äöüÄÖÜß]/i);
            collected.push(markdown);
            return markdown;
        });
        outputs.push(collected);
    }
    assert.deepEqual(outputs[0], outputs[1]);
}

test('grouped and single declarations have the same semantic documentation and no list details', async () => {
    await checkHovers(hover => {
        for (const name of ['First', 'Second', 'Third']) {
            const doc = hover(name);
            assert.equal(doc, `# \`${name}\`\n\n**Symbol:** module variable\n\n**Type:** \`Count\``);
            assert.equal(hover(name, 0, true), `# \`${name}\``);
        }
        assert.match(hover('Value Count'), /\*\*Symbol:\*\* structure component/);
    });
});

test('TYPE definition and use display the same actual type without repeating its name', async () => {
    await checkHovers(hover => {
        const declaration = hover('Count FIXED');
        assert.match(declaration, /\*\*Type:\*\* `FIXED\(31\)`/);
        assert.equal(declaration, hover('Count];'));
        assert.doesNotMatch(hover('Count FIXED', 0, true), /\*\*Type:\*\*/);
    });
});

test('INIT uses existing binding and reference-transfer facts without inventing calls or values', async () => {
    await checkHovers(hover => {
        const target = hover('INIT(Target)', 5);
        assert.match(target, /\*\*Type:\*\* `FIXED`/);
        assert.match(target, /Used as a reference target/);
        const constant = hover('INIT(Limit)', 5);
        assert.match(constant, /\*\*Evaluated value:\*\* `32`/);
        assert.doesNotMatch(constant, /Used as a reference target/);
        const fn = hover('INIT(F)', 5);
        assert.match(fn, /\*\*Symbol:\*\* function/);
        assert.match(fn, /Used as a reference target/);
        assert.doesNotMatch(hover('INIT(Target)', 5, true), /\*\*Type:\*\*|reference target/);
    });
});

test('specification parameters and special types have English hovers without creating symbol bindings', async () => {
    await checkHovers(hover => {
        for (const name of ['Left', 'Right']) {
            const doc = hover(name);
            assert.match(doc, /Parameter name in a procedure signature/);
            assert.match(doc, /\*\*Passing mode:\*\* by identification \(IDENT\)/);
            assert.match(doc, /\*\*Assignment protection:\*\* `INV`/);
            assert.doesNotMatch(doc, /\*\*Symbol:\*\*/);
        }
        assert.match(hover('INV FIXED IDENT, Device'), /protected against assignments/);
        assert.match(hover('IDENT, Device'), /by identification rather than by value/);
        assert.match(hover('DATION INOUT'), /Dation parameter/);
        assert.match(hover('INOUT ALPHIC'), /Transfer direction/);
        assert.match(hover('ALPHIC IDENT'), /Transfer class/);
        assert.match(hover('ENTRY(('), /procedure signature/);
        assert.match(hover('PROC(INV FIXED IDENT)'), /function signature/);
        assert.match(hover('Worker:'), /\*\*Symbol:\*\* task/);
        assert.match(hover('SPC External'), /Specifies an object or a procedure/);
    });
});

test('declarations and bound references use the same literal identifier heading after transport', async () => {
    const source = `MODULE M; PROBLEM;
#DEFINE My_Limit = 1;
DCL My_Value FIXED;
My_Proc: PROC; GOTO My_Label; My_Label: My_Value = 1; END;
Runner: TASK; CALL My_Proc; END;
MODEND;`;
    const result = await new Validator({info() {},warn() {},error() {}}).analyze(
        {uri, getText: () => source} as Parameters<Validator['analyze']>[0], defaultSettings,
        {resolveInclude: () => null});
    assert.equal(result.hasErrors(), false);
    const outputs = [result, decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)))].map(current => {
        const analysis = current.rootAnalysis;
        return ['My_Limit =', 'My_Value FIXED', 'My_Value =', 'My_Proc:', 'My_Proc;', 'My_Label;', 'My_Label:'].map(fragment => {
            const lookup = analysis.ast.lookupSourceValue({uri, offset: source.indexOf(fragment)});
            assert.ok(lookup, fragment);
            const markdown = AstLookupResultDocumentationProvider.getDocumentation(lookup, analysis.semanticContext, analysis.callSignatures);
            assert.ok(markdown, fragment);
            assert.equal(markdown.split('\n')[0], `# \`${fragment.split(/[ :;]/)[0]}\``);
            return markdown;
        });
    });
    assert.deepEqual(outputs[0], outputs[1]);
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { IncludeDocumentationProvider } from '../includeDocumentationProvider';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { Validator } from '../../validation/validator';
import { filePathFromUri } from '../../utility/uriUtils';

const uri = 'file:///project/main.P';
const header = 'P=MPC603; SC=2000; MODULE M; PROBLEM;\n';
const logger = { info() {}, warn() {}, error() {} };
async function analyze(text: string, files: Record<string, string>) {
    const resolver = {
        resolveIncludeUri(from: string, path: string) { return new URL(path, from).href; },
        resolveInclude(from: string, path: string) {
            const target = new URL(path, from).href;
            const body = files[target];
            return body === undefined ? null : {uri: target, getText: () => body};
        }
    };
    const result = await new Validator(logger).analyze({uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings, resolver);
    const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
    return {result, variants: [result, restored]};
}
const hover = IncludeDocumentationProvider.getDocumentation;
const target = (name: string) => `**Included file:** \`${filePathFromUri(new URL(name, uri).href)}\``;

test('internal and external include hover covers keyword and path, including an empty file', async () => {
    const text = header + '#INCLUDE A.INC; ! comment\n#include "B.INC"\nMODEND;';
    const {result, variants} = await analyze(text, {'file:///project/A.INC':'', 'file:///project/B.INC':'! empty\n'});
    assert.equal(result.hasErrors(), false);
    for (const r of variants) {
        for (const [needle, name] of [['#INCLUDE', 'A.INC'], ['A.INC', 'A.INC'], ['#include', 'B.INC'], ['B.INC', 'B.INC']] as const) {
            assert.ok(hover(r, {uri, offset:text.indexOf(needle)})?.includes(target(name)), needle);
        }
        assert.equal(hover(r, {uri, offset:text.indexOf('! comment')}), undefined);
        assert.equal(hover(r, {uri, offset:text.indexOf('MODEND')}), undefined);
    }
});

test('nested include hover requires the selected execution, including a macro-expanded path', async () => {
    const outer = 'file:///project/Outer.INC';
    const text = header + '#define Path "A.INC"\n#include "Outer.INC"\n#undef Path\n#define Path "B.INC"\n#include "Outer.INC"\nMODEND;';
    const body = '#INCLUDE Path;\n';
    const {result, variants} = await analyze(text, {[outer]:body, 'file:///project/A.INC':'! a\n', 'file:///project/B.INC':'! b\n'});
    assert.equal(result.hasErrors(), false, [...result.problems].map(p=>p.message).join('\n'));
    for (const r of variants) {
        const parents = r.includeOccurrences.filter(o => o.sourceUri === outer);
        assert.equal(parents.length, 2);
        const position = {uri:outer, offset:body.indexOf('Path')};
        assert.equal(hover(r, position), undefined);
        assert.equal(hover(r, position, 'unknown'), undefined);
        assert.ok(hover(r, position, parents[0]!.id)?.includes(target('A.INC')));
        assert.ok(hover(r, position, parents[1]!.id)?.includes(target('B.INC')));
    }
});

test('inactive and missing includes have no invented resolved file', async () => {
    const text = header + '#ifdef Missing\n#include "Inactive.INC"\n#endif\n#INCLUDE Missing.INC;\nMODEND;';
    const {variants} = await analyze(text, {});
    for (const r of variants) {
        assert.equal(hover(r, {uri, offset:text.indexOf('Inactive.INC')}), undefined);
        assert.equal(hover(r, {uri, offset:text.indexOf('Missing.INC')}), undefined);
    }
});

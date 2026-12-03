// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Position } from 'vscode-languageserver';
import { SourceValue } from '../../core/sourceValue';
import { FileSource } from '../../source/fileSource';
import { MacroOccurrenceIndex } from '../../preproc/macroOccurrenceIndex';
import { SymbolAccessKind } from '../../semantic/symbolUsageIndex';
import { defaultSettings } from '../../settings/pearlSettings';
import { Validator } from '../../validation/validator';
import type { Analysis } from '../../validation/analysis';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { createDocumentHighlights, documentHighlightsForSource } from '../createDocumentHighlights';
import { findReferences } from '../findReferences';
import { collectCrossUnitUnusedFacts } from '../crossUnitUnusedFacts';

const uri = 'file:///project/main.P';
const inc = 'file:///project/Shared.inc';
const header = 'P=MPC603; SC=2000; MODULE M; PROBLEM;\n';
const logger = { info() {}, warn() {}, error() {} };
const Text = 1, Read = 2, Write = 3;

function editor(text: string) {
    return {
        version: 1,
        getText: () => text,
        positionAt(offset: number): Position {
            const lines = text.slice(0, offset).split('\n');
            return {line: lines.length - 1, character: lines.at(-1)!.length};
        },
        offsetAt(position: Position): number {
            return text.split('\n').slice(0, position.line).reduce((n, line) => n + line.length + 1, 0) + position.character;
        }
    };
}

async function analyze(body: string, includes: Record<string, string> = {}, prefix = '') {
    const text = prefix + header + body + '\nMODEND;';
    const files: Record<string, string> = {[uri]: text, ...includes};
    const resolver = {
        resolveIncludeUri(from: string, path: string) { return new URL(path, from).href; },
        resolveInclude(from: string, path: string) {
            const target = new URL(path, from).href;
            const content = includes[target];
            return content === undefined ? null : {uri: target, getText: () => content};
        }
    };
    const result = await new Validator(logger).analyze({uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings, resolver);
    const registry = {get(candidate: string) {
        const source = files[candidate];
        return source === undefined ? null : editor(source);
    }} as unknown as DocumentRegistry;
    assert.equal(result.hasErrors(), false, [...result.problems].map(p => p.message).join('\n'));
    const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
    return {text, registry, result, restored};
}
function offset(text: string, needle: string, delta = 0): number {
    const start = text.indexOf(needle);
    assert.ok(start >= 0, needle);
    return start + delta;
}
function expected(text: string, start: number, length: number, kind: number) {
    const doc = editor(text);
    return {range: {start: doc.positionAt(start), end: doc.positionAt(start + length)}, kind};
}

for (const transported of [false, true]) {
    const mode = transported ? 'worker' : 'local';
    test(`highlights project reads, writes and metadata without conflating same-named locals (${mode})`, async () => {
        const f = await analyze(`DCL N FIXED(31); DCL R REF FIXED(31);
CounterUser: PROC; DCL Counter FIXED(31);
Counter = 1;
Counter = Counter + 1;
N = SIZEOF(Counter);
R = Counter;
END;
Shadow: PROC; DCL Counter FIXED(31); Counter = 2; END;`);
        const a = (transported ? f.restored : f.result).rootAnalysis;
        const at = (needle: string, delta = 0) => offset(f.text, needle, delta);
        const sites = [
            expected(f.text, at('DCL Counter', 4), 7, Text),
            expected(f.text, at('Counter = 1'), 7, Write),
            expected(f.text, at('Counter = Counter'), 7, Write),
            expected(f.text, at('Counter = Counter', 'Counter = '.length), 7, Read),
            expected(f.text, at('SIZEOF(Counter)', 7), 7, Text),
            expected(f.text, at('R = Counter', 4), 7, Text)
        ];
        for (const site of sites) {
            assert.deepEqual(createDocumentHighlights(a, uri, site.range.start, f.registry), sites);
        }
        assert.deepEqual(createDocumentHighlights(a, uri, sites[1]!.range.end, f.registry), sites);
        assert.deepEqual(findReferences(a, uri, sites[1]!.range.start, true, f.registry).map(r => r.range), sites.map(s => s.range));
        const shadow = expected(f.text, at('Counter = 2'), 7, Write);
        assert.deepEqual(createDocumentHighlights(a, uri, shadow.range.start, f.registry), [
            expected(f.text, at('Shadow: PROC; DCL Counter', 'Shadow: PROC; DCL '.length), 7, Text), shadow
        ]);
    });

    test(`highlights keep SPC/PROC identity and document boundaries (${mode})`, async () => {
        const f = await analyze(`SPC Helper PROC;
#include "Shared.inc"
Use: PROC; CALL Helper; END;`, {[inc]: 'Helper: PROC; END;\n'});
        const result = transported ? f.restored : f.result;
        const a = result.rootAnalysis;
        const sites = createDocumentHighlights(a, uri, editor(f.text).positionAt(offset(f.text, 'SPC Helper', 4)), f.registry);
        assert.deepEqual(sites.map(s => s.range), [
            expected(f.text, offset(f.text, 'SPC Helper', 4), 6, Text).range,
            expected(f.text, offset(f.text, 'CALL Helper', 5), 6, Read).range
        ]);
        assert.equal(sites[0]!.kind, Text);
        const occurrence = result.includeOccurrences.find(o => o.sourceUri === inc)!;
        assert.deepEqual(createDocumentHighlights(a, inc, {line: 0, character: 2}, f.registry, {
            occurrenceSpan: occurrence.expandedSpan,
            ...(occurrence.source ? {occurrenceSource: occurrence.source} : {})
        }), [expected('Helper: PROC; END;\n', 0, 6, Text)]);
        assert.equal(findReferences(a, uri, sites[0]!.range.start, true, f.registry).length, 3);
    });

    test(`operator highlights are overload-specific and use existing cursor fallback (${mode})`, async () => {
        const f = await analyze(`TYPE Pair STRUCT[Value FIXED];
OPERATOR +(A INV Pair IDENT,B FIXED(31)) RETURNS(Pair); RETURN(A); END;
OPERATOR +(A INV Pair IDENT,B FIXED(15)) RETURNS(Pair); RETURN(A); END;
Use: PROC; DCL X Pair; DCL W FIXED(31); DCL N FIXED(15);
X=X + W; X=X + N; X=X + W; W=W+W; END;`);
        const a = (transported ? f.restored : f.result).rootAnalysis;
        const cursor = offset(f.text, 'X=X + W', 4);
        const sites = createDocumentHighlights(a, uri, editor(f.text).positionAt(cursor), f.registry);
        assert.equal(sites.length, 3);
        assert.ok(sites.every(site => site.kind === Text));
        assert.deepEqual(createDocumentHighlights(a, uri, editor(f.text).positionAt(cursor + 1), f.registry), sites);
        assert.equal(createDocumentHighlights(a, uri, editor(f.text).positionAt(offset(f.text, 'X=X + N', 4)), f.registry).length, 2);
        assert.deepEqual(createDocumentHighlights(a, uri, editor(f.text).positionAt(offset(f.text, 'W=W+W', 3)), f.registry), []);
    });

    test(`external macro precedence and selected include execution (${mode})`, async () => {
        const shared = `#ifdef WRITEMODE\nNAME = 1;\n#else\nN = NAME;\n#endif\n`;
        const f = await analyze(`DCL Counter FIXED; DCL N FIXED;
Use: PROC;
#define WRITEMODE "1"
#include "Shared.inc"
#undef WRITEMODE
#include "Shared.inc"
END;`, {[inc]: shared}, '#define NAME "Counter"\n');
        const result = transported ? f.restored : f.result;
        const a = result.rootAnalysis;
        const executions = result.includeOccurrences.filter(o => o.sourceUri === inc);
        assert.equal(executions.length, 2);
        const positions = [offset(shared, 'NAME ='), offset(shared, 'N = NAME', 4)];
        for (const [i, occurrence] of executions.entries()) {
            assert.ok(occurrence.source);
            const context = {occurrenceSpan: occurrence.expandedSpan, occurrenceSource: occurrence.source, repeatedSource: true};
            const sites = createDocumentHighlights(a, inc, editor(shared).positionAt(positions[i]!), f.registry, context);
            assert.deepEqual(sites, [expected(shared, positions[i]!, 4, Text)]);
            assert.deepEqual(createDocumentHighlights(a, inc, editor(shared).positionAt(positions[1 - i]!), f.registry, context), []);
        }
        const macro = createDocumentHighlights(a, uri, editor(f.text).positionAt(offset(f.text, '#define NAME', 8)), f.registry);
        assert.deepEqual(macro, [expected(f.text, offset(f.text, '#define NAME', 8), 4, Text)]);
        // The macro's expansion must not be mistaken for an ordinary reference
        // to Counter on the physical macro token.
        assert.equal(a.macroOccurrences.all.find(group => group.definition.name === 'NAME')!.references.length, 2);
    });

    test(`same symbol across repeated includes is projected only for the selected execution (${mode})`, async () => {
        const shared = `#IF Mode;\nCounter = 1;\n#ELSE;\nN = Counter;\n#FIN;\n`;
        const f = await analyze(`DCL Counter FIXED; DCL N FIXED;
P: PROC; DCL Mode INV FIXED INIT(1);
#INCLUDE Shared.inc;
END;
Q: PROC; DCL Mode INV FIXED INIT(0);
#INCLUDE Shared.inc;
END;`, {[inc]: shared});
        const result = transported ? f.restored : f.result;
        const a = result.rootAnalysis;
        const executions = result.includeOccurrences.filter(o => o.sourceUri === inc);
        assert.equal(executions.length, 2);
        const positions = [offset(shared, 'Counter ='), offset(shared, 'N = Counter', 4)];
        for (const [i, occurrence] of executions.entries()) {
            assert.ok(occurrence.source);
            const context = {occurrenceSpan: occurrence.expandedSpan, occurrenceSource: occurrence.source, repeatedSource: true};
            const sites = createDocumentHighlights(a, inc, editor(shared).positionAt(positions[i]!), f.registry, context);
            assert.deepEqual(sites, [expected(shared, positions[i]!, 7, i === 0 ? Write : Read)]);
            assert.deepEqual(createDocumentHighlights(a, inc, editor(shared).positionAt(positions[1-i]!), f.registry, context), []);
            assert.equal(findReferences(a, inc, editor(shared).positionAt(positions[i]!), true, f.registry, undefined,
                occurrence.expandedSpan, occurrence.source).length, 3);
        }
    });
}

test('ambiguous groups fail closed and conflicting mapped access modes become Text', () => {
    const text = 'X; X;';
    const source = new FileSource(uri, text);
    const occurrence = (start: number) => new SourceValue('X', {source, span: {start, end: start+1}});
    const declaration = occurrence(0), read = occurrence(3), write = occurrence(3);
    const group = {declaration, declarations: [declaration], references: [read, write]};
    const analysis = {symbolOccurrences: {all: [group]}, macroOccurrences: new MacroOccurrenceIndex([], []),
        semanticContext: {operators: {occurrences: []}, symbolUsages: {lookupAccess: (value: SourceValue<string>) =>
            ({kind: value === read ? SymbolAccessKind.Read : SymbolAccessKind.Write})}}} as unknown as Analysis;
    const registry = {get: () => editor(text)} as unknown as DocumentRegistry;
    assert.deepEqual(createDocumentHighlights(analysis, uri, {line: 0, character: 0}, registry), [
        expected(text, 0, 1, Text), expected(text, 3, 1, Text)
    ]);
    const ambiguous = {...analysis, symbolOccurrences: {all: [group, {declaration: occurrence(0), declarations: [occurrence(0)], references: []}]}} as unknown as Analysis;
    assert.deepEqual(createDocumentHighlights(ambiguous, uri, {line: 0, character: 0}, registry), []);
});

test('document request without a current analysis or a selected include returns no highlights', () => {
    const registry = {get: () => editor('X;'), getAnalysisResultForSource: (_uri: string, version: number) => {
        assert.equal(version, 1);
        return undefined;
    }} as unknown as DocumentRegistry;
    assert.deepEqual(documentHighlightsForSource(uri, {line: 0, character: 0}, registry), []);
    assert.deepEqual(documentHighlightsForSource(uri, {line: 0, character: 0}, {get: () => null} as unknown as DocumentRegistry), []);
});

test('dimension and compiler constant uses are neutral highlights', async () => {
    const f = await analyze(`DCL A(10) FIXED; DCL N FIXED(31);
DCL Flag INV FIXED INIT(1);
#IFDEF Flag;
#IF Flag;
DCL Extra FIXED;
#FIN;
#FIN;
P: PROC; N = UPB A; N = A(1); END;`);
    for (const result of [f.result, f.restored]) {
        const a = result.rootAnalysis;
        const flag = offset(f.text, 'DCL Flag', 4);
        const sites = createDocumentHighlights(a, uri, editor(f.text).positionAt(flag), f.registry);
        assert.deepEqual(sites, [
            expected(f.text, flag, 4, Text),
            expected(f.text, offset(f.text, '#IFDEF Flag', 7), 4, Text),
            expected(f.text, offset(f.text, '#IF Flag', 4), 4, Text)
        ]);
        assert.deepEqual(createDocumentHighlights(a, uri, editor(f.text).positionAt(offset(f.text, 'UPB A', 4)), f.registry), [
            expected(f.text, offset(f.text, 'DCL A', 4), 1, Text),
            expected(f.text, offset(f.text, 'UPB A', 4), 1, Text),
            expected(f.text, offset(f.text, 'A(1)'), 1, Read)
        ]);
    }
});

for (const transported of [false, true]) {
    test(`structure component highlights distinguish reads, writes and REF boundaries (${transported ? 'worker' : 'local'})`, async () => {
        const f = await analyze(`TYPE Cell STRUCT[Value FIXED, Spare FIXED];
TYPE Other STRUCT[Value FIXED];
TYPE Holder STRUCT[Link REF Cell];
DCL Obj Cell; DCL H Holder; DCL O Other; DCL N FIXED;
Use: PROC;
Obj.Value = 1;
N = Obj.Value;
H.Link = Obj;
H.Link.Value = 2;
N = H.Link.Value;
O.Value = 3;
END;`);
        const a = (transported ? f.restored : f.result).rootAnalysis;
        const at = (needle: string, delta = 0) => offset(f.text, needle, delta);
        const values = [
            expected(f.text, at('Cell STRUCT[Value', 'Cell STRUCT['.length), 5, Text),
            expected(f.text, at('Obj.Value =', 4), 5, Write),
            expected(f.text, at('N = Obj.Value', 8), 5, Read),
            expected(f.text, at('H.Link.Value =', 7), 5, Write),
            expected(f.text, at('N = H.Link.Value', 11), 5, Read)
        ];
        for (const site of values) {
            assert.deepEqual(createDocumentHighlights(a, uri, site.range.start, f.registry), values);
        }
        const links = [
            expected(f.text, at('Holder STRUCT[Link', 'Holder STRUCT['.length), 4, Text),
            expected(f.text, at('H.Link =', 2), 4, Write),
            expected(f.text, at('H.Link.Value =', 2), 4, Read),
            expected(f.text, at('N = H.Link.Value', 6), 4, Read)
        ];
        for (const site of links) {
            assert.deepEqual(createDocumentHighlights(a, uri, site.range.start, f.registry), links);
        }
        const other = [
            expected(f.text, at('Other STRUCT[Value', 'Other STRUCT['.length), 5, Text),
            expected(f.text, at('O.Value =', 2), 5, Write)
        ];
        assert.deepEqual(createDocumentHighlights(a, uri, other[1]!.range.start, f.registry), other);
        const usages = a.semanticContext!.symbolUsages.all;
        const spare = usages.find(u => u.declaration.value === 'Spare')!;
        assert.equal(spare.references.length, 0);
        assert.equal(spare.unused, false);
        assert.ok(!a.semanticContext!.diagnostics.some(d => /'(Value|Link|Spare)'/.test(d.message)));
    });
}


test('component access data does not become cross-unit unused evidence', async () => {
    const shared = 'TYPE Cell STRUCT[Value FIXED, Spare FIXED]; DCL Obj Cell;\n';
    const f = await analyze(`#include "Shared.inc"
Use: PROC; Obj.Value = 1; END;`, {[inc]: shared});
    for (const result of [f.result, f.restored]) {
        const usages = result.rootAnalysis.semanticContext!.symbolUsages.all;
        assert.ok(usages.some(u => u.declaration.value === 'Value' && u.written));
        const facts = collectCrossUnitUnusedFacts(result, f.registry);
        assert.ok(facts.some(fact => fact.identity.includes('"Obj"')));
        assert.ok(facts.every(fact => !fact.identity.includes('"Value"') && !fact.identity.includes('"Spare"')));
    }
});

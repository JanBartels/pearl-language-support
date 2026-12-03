// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { mapToOriginalLocation } from '../../../core/sourceOffset';
import type { SourceValue } from '../../../core/sourceValue';
import { defaultSettings } from '../../../settings/pearlSettings';
import { Validator } from '../../../validation/validator';
import type { AnalysisResult } from '../../../validation/analysisResult';
import type { SemanticContextWire } from '../semanticGraphTransport';
import { decodeAnalysisResult, encodeAnalysisResult, type AnalysisResultWire } from '../analysisResultTransport';

const uri = 'file:///transport/main.P';
const includeUri = 'file:///transport/Operator.INC';
const included = 'OPERATOR +(A INV Pair IDENT,B Prec) RETURNS(Pair); CALL Helper; RETURN(A); END;\n';
const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
TYPE Pair STRUCT[Value FIXED];
SPC Helper PROC;
#define Prec "FIXED(15)"
#include "Operator.INC"
#undef Prec
#define Prec "FIXED(31)"
#include "Operator.INC"
#undef Prec
F: PROC RETURNS(FIXED); RETURN(1); END;
Helper: PROC; CALL Helper; END;
Runner: TASK;
DCL R REF PROC RETURNS(FIXED) INIT(F);
DCL X Pair; DCL N FIXED(15); DCL W FIXED(31); DCL V FLOAT;
R = F; N = F; N = R(); V = SIN(1.0); X = X + N; X = X + W;
CALL Missing; CALL Helper(1);
END;
MODEND;`;

async function analyze(): Promise<AnalysisResult> {
    // Validator only needs the source URI and text; no editor runtime required.
    return new Validator({info() {}, warn() {}, error() {}}).analyze(
        {uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings, {
            resolveIncludeUri: () => includeUri,
            resolveInclude: () => ({uri: includeUri, getText: () => included})
        });
}

function checkIdentities(result: AnalysisResult): void {
    const semantic = result.rootAnalysis.semanticContext!;
    const index = semantic.calls;
    const operators = index.model.callables.filter(c => c.kind === 'operator');
    const runner = index.model.callables.find(c => c.declaration.value === 'Runner')!;
    const helper = index.model.callables.find(c => c.declaration.value === 'Helper')!;
    const fn = index.model.callables.find(c => c.declaration.value === 'F')!;
    assert.equal(operators.length, 2);
    assert.equal(index.model.callables.length, 5);
    const occurrences = result.includeOccurrences.filter(o => o.sourceUri === includeUri);
    assert.equal(occurrences.length, 2);
    const source = (v: SourceValue<string>) => mapToOriginalLocation(v.location!).source;
    assert.notEqual(operators[0]!.declaration, operators[1]!.declaration);
    assert.equal(source(operators[0]!.declaration), occurrences[0]!.source);
    assert.equal(source(operators[1]!.declaration), occurrences[1]!.source);
    for (const op of operators) {
        assert.equal(index.callable(op.declaration), op);
        assert.ok(semantic.operators.declarations.has(op.declaration));
        assert.equal(index.incoming(op.declaration).length, 1);
        const call = index.outgoing(op.declaration)[0]!;
        assert.equal(source(call.site), source(op.declaration));
        assert.ok(call.target.kind === 'static');
        assert.equal(call.target.declaration, helper.declaration);
    }
    assert.equal(index.incoming(fn.declaration).length, 1, 'INIT and REF assignment are not calls');
    assert.equal(index.incoming(helper.declaration).length, 4, 'two includes, recursion and failed call');
    assert.deepEqual(index.outgoing(runner.declaration).map(c => [c.site.value,c.form,c.target.kind,c.validation]), [
        ['F','function','static','accepted'], ['R','function','indirect','accepted'],
        ['SIN','function','builtin','accepted'], ['+','operator','static','accepted'],
        ['+','operator','static','accepted'], ['Missing','statement','unresolved','notAccepted'],
        ['Helper','statement','static','notAccepted']
    ]);
    for (const call of index.model.calls) {
        assert.equal(index.atSite(call.site), call);
        if (call.caller) assert.ok(index.outgoing(call.caller).includes(call));
        if (call.target.kind === 'static') {
            assert.ok(index.incoming(call.target.declaration).includes(call));
            if (call.form === 'operator') assert.equal(semantic.operators.bindings.get(call.site), call.target.declaration);
            else {
                const symbol = semantic.bindings.get(call.site);
                assert.ok(symbol);
                assert.equal(semantic.localSpecificationRelations.get(symbol.name)?.definition ?? symbol.name, call.target.declaration);
            }
        } else if (call.target.kind === 'indirect') {
            assert.equal(call.target.reference, semantic.bindings.get(call.site)?.name);
        }
    }
}

function rootContext(wire: AnalysisResultWire): SemanticContextWire {
    return wire.analyses[wire.rootIndex]!.semantic.context;
}
function replaceContext(wire: AnalysisResultWire, context: SemanticContextWire): AnalysisResultWire {
    return {...wire, analyses: wire.analyses.map((a,i) => i === wire.rootIndex
        ? {...a, semantic: {...a.semantic, context}} : a)};
}

test('call model survives repeated complete wire roundtrips with shared binding and include identities', async () => {
    let result = await analyze();
    checkIdentities(result);
    const wire = encodeAnalysisResult(result);
    const expected = rootContext(wire);
    for (let i=0; i<2; i++) {
        result = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
        checkIdentities(result);
        const context = rootContext(encodeAnalysisResult(result));
        assert.deepEqual(context.callables, expected.callables);
        assert.deepEqual(context.calls, expected.calls);
    }
});

test('call transport rejects incompatible versions, missing facts, and dangling SourceValue IDs', async () => {
    const wire = encodeAnalysisResult(await analyze());
    const c = rootContext(wire);
    assert.throws(() => decodeAnalysisResult({...wire, version: 8} as unknown as AnalysisResultWire), /version/i);
    assert.throws(() => decodeAnalysisResult({...wire, semanticGraph: {...wire.semanticGraph, version: 7}} as unknown as AnalysisResultWire), /version/i);
    assert.throws(() => decodeAnalysisResult(replaceContext(wire, {...c, calls: undefined} as unknown as SemanticContextWire)), /Malformed call model/);
    assert.throws(() => decodeAnalysisResult(replaceContext(wire, {...c, callables: undefined} as unknown as SemanticContextWire)), /Malformed call model/);
    const missing = 99999999;
    const bad = {...c, calls: [{...c.calls[0]!, site: missing}]};
    assert.throws(() => decodeAnalysisResult(replaceContext(wire, bad)), /Missing SourceValue identity/);
    assert.throws(() => decodeAnalysisResult(replaceContext(wire, {...c, callables: [{...c.callables[0]!, start: missing}]})), /Missing SourceValue identity/);
});

test('call transport rejects conflicting facts, invalid targets, and accepted unresolved calls', async () => {
    const wire = encodeAnalysisResult(await analyze());
    const c = rootContext(wire);
    const task = c.callables.find(x => x.kind === 'task')!;
    const op = c.callables.find(x => x.kind === 'operator')!;
    const call = c.calls.find(x => x.form === 'statement' && x.target.kind === 'static')!;
    const reject = (context: SemanticContextWire, pattern: RegExp) =>
        assert.throws(() => decodeAnalysisResult(replaceContext(wire, context)), pattern);
    reject({...c, calls: [{...call, target: {kind:'static', declaration: task.declaration}}]}, /Invalid static call target/);
    reject({...c, calls: [{...call, target: {kind:'static', declaration: op.declaration}}]}, /Invalid static call target/);
    reject({...c, calls: [{...call, caller: call.site}]}, /Unknown or non-body caller/);
    reject({...c, calls: [{...call, target: {kind:'unresolved', reason:'unknown'}, validation:'accepted'}]}, /Unresolved call cannot be accepted/);
    reject({...c, calls: [call, {...call, validation: call.validation === 'accepted' ? 'notAccepted' : 'accepted'}]}, /Conflicting semantic call/);
    reject({...c, callables: [...c.callables, {...op, end: op.start}]}, /Conflicting callable declaration/);
    reject({...c, calls: [{...call, validation:'invalid'}]} as unknown as SemanticContextWire, /Malformed call transport/);
});

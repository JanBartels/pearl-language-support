// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import type { SemanticCallIndex } from '../semanticCallIndex';

const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///project/main.P';
async function analyze(body: string, includes: Record<string,string> = {}) {
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;\n${body}\nMODEND;`;
    const result = await new Validator(logger).analyze({uri,getText:()=>text} as Parameters<Validator['analyze']>[0], defaultSettings, {
        resolveIncludeUri(from,path) { return new URL(path,from).href; },
        resolveInclude(from,path) {
            const name=new URL(path,from).href;
            return includes[name]===undefined?null:{uri:name,getText:()=>includes[name]!};
        }
    });
    const restored=decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
    const contexts=[result.rootAnalysis.semanticContext!,restored.rootAnalysis.semanticContext!];
    for (const context of contexts) {
        for (const call of context.calls.model.calls) {
            if (call.target.kind !== 'static') continue;
            if (call.form === 'operator') assert.equal(context.operators.bindings.get(call.site),call.target.declaration);
            else {
                const symbol=context.bindings.get(call.site);
                assert.ok(symbol);
                assert.equal(context.localSpecificationRelations.get(symbol.name)?.definition ?? symbol.name,call.target.declaration);
            }
        }
    }
    return {result, indices:contexts.map(context=>context.calls)};
}
function descriptor(index:SemanticCallIndex,name:string) {
    const matches=index.model.callables.filter(c=>c.declaration.value===name);
    assert.equal(matches.length,1,name);
    return matches[0]!;
}

test('direct, recursive, implicit and external calls use declaration identity, including paired SPC',async()=>{
    const {indices}=await analyze(`SPC P PROC; SPC External PROC GLOBAL;
Runner: TASK; CALL P; END;
P: PROC; CALL P; CALL External; END;`);
    for(const index of indices){
        const p=descriptor(index,'P'), runner=descriptor(index,'Runner'), external=descriptor(index,'External');
        assert.equal(external.implementation,'interface');
        assert.equal(p.implementation,'body');
        assert.equal(index.incoming(p.declaration).length,2);
        assert.equal(index.outgoing(runner.declaration).length,1);
        assert.equal(index.outgoing(p.declaration).length,2);
        assert.equal(index.incoming(external.declaration)[0]?.caller,p.declaration);
        for(const call of index.model.calls) assert.equal(index.atSite(call.site),call);
    }
});

test('bare function addresses in assignments and actuals are not calls; explicit and implicit invocations are',async()=>{
    const {indices}=await analyze(`DCL R REF PROC RETURNS(FIXED);
DCL N FIXED;
F: PROC RETURNS(FIXED); RETURN(1); END;
Use: PROC(P REF PROC RETURNS(FIXED)); END;
Runner: TASK; R = F; CALL Use((F)); N = F; N = F(); N = R(); END;`);
    for(const index of indices){
        const f=descriptor(index,'F'), runner=descriptor(index,'Runner');
        assert.equal(index.incoming(f.declaration).length,2);
        const outgoing=index.outgoing(runner.declaration);
        assert.deepEqual(outgoing.map(c=>[c.site.value,c.form,c.target.kind]),[
            ['Use','statement','static'],['F','function','static'],['F','function','static'],['R','function','indirect']]);
        assert.equal(outgoing[3]?.validation,'accepted');
    }
});

test('operator edges distinguish overloads and intrinsic operations; selected bodies can call procedures',async()=>{
    const {indices}=await analyze(`TYPE Pair STRUCT[Value FIXED]; DCL X Pair; DCL N FIXED(15); DCL W FIXED(31);
Work: PROC; END;
OPERATOR +(A INV Pair IDENT,B FIXED(15)) RETURNS(Pair); CALL Work; RETURN(A); END;
OPERATOR +(A INV Pair IDENT,B FIXED(31)) RETURNS(Pair); RETURN(A); END;
Runner: TASK; X = X + N; X = X + W; W = W + W; END;`);
    for(const index of indices){
        const ops=index.model.callables.filter(c=>c.kind==='operator');
        assert.equal(ops.length,2);
        for(const op of ops) assert.equal(index.incoming(op.declaration).length,1);
        assert.equal(index.outgoing(ops[0]!.declaration)[0]?.site.value,'Work');
        assert.equal(index.outgoing(descriptor(index,'Runner').declaration).length,2);
    }
});

test('invalid explicit calls retain known target and failed status; indirect and unknown never invent a callee',async()=>{
    const {indices}=await analyze(`DCL N FIXED; DCL R REF PROC(FIXED); P: PROC(A FIXED); END;
Runner: TASK; CALL P; CALL R(1); CALL Missing; CALL N; END;`);
    for(const index of indices){
        const calls=index.outgoing(descriptor(index,'Runner').declaration);
        assert.deepEqual(calls.map(c=>[c.site.value,c.target.kind,c.validation]),[
            ['P','static','notAccepted'],['R','indirect','accepted'],['Missing','unresolved','notAccepted'],['N','unresolved','notAccepted']]);
        assert.equal(index.incoming(descriptor(index,'P').declaration).length,1);
    }
});

test('calls inside included statements retain physical origin and distinct expansion identities',async()=>{
    const inc='file:///project/Body.INC';
    const {indices}=await analyze(`P: PROC; END; Runner: TASK;\n#include "Body.INC"\n#include "Body.INC"\nEND;`,{[inc]:'CALL P;\n'});
    for(const index of indices){
        const calls=index.outgoing(descriptor(index,'Runner').declaration);
        assert.equal(calls.length,2);
        assert.notEqual(calls[0]?.site,calls[1]?.site);
        assert.ok(calls.every(c=>c.site.location?.source.uri===inc));
        assert.equal(index.incoming(descriptor(index,'P').declaration).length,2);
    }
});

test('builtin calls, builtin values, array indexing and INIT procedure addresses are distinguished',async()=>{
    const {indices}=await analyze(`F: PROC RETURNS(FIXED); RETURN(1); END;
Runner: TASK; DCL R REF PROC RETURNS(FIXED) INIT(F); DCL A(10) FLOAT; DCL N FLOAT;
N = SIN(A(1)); END;`);
    for(const index of indices){
        const calls=index.outgoing(descriptor(index,'Runner').declaration);
        assert.equal(calls.length,1);
        assert.equal(calls[0]?.site.value,'SIN');
        assert.equal(calls[0]?.target.kind,'builtin');
        assert.equal(index.incoming(descriptor(index,'F').declaration).length,0);
    }
});

test('rejected operator bodies do not become callers or static targets',async()=>{
    const {indices}=await analyze(`P: PROC; END;
OPERATOR -(A FIXED) RETURNS(FIXED); CALL P; RETURN(A); END;
Runner: TASK; CALL P; END;`);
    for(const index of indices){
        assert.equal(index.model.callables.some(c=>c.kind==='operator'),false);
        assert.equal(index.incoming(descriptor(index,'P').declaration).length,1);
    }
});

test('a rejected selected operator keeps its target but provides no expression result',async()=>{
    const {result,indices}=await analyze(`TYPE Pair STRUCT[Value FIXED]; DCL X Pair; DCL N FIXED;
OPERATOR +(A INV Pair IDENT,B FIXED IDENT) RETURNS(Pair); RETURN(A); END;
OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
Runner: TASK; X=X+N; X=X+1; END;`);
    for(const index of indices){
        const ops=index.model.callables.filter(c=>c.kind==='operator');
        assert.equal(ops.length,2);
        const attempts=index.outgoing(descriptor(index,'Runner').declaration);
        assert.deepEqual(attempts.map(c=>[c.target,c.validation]),[
            [{kind:'static',declaration:ops[0]!.declaration},'accepted'],
            [{kind:'static',declaration:ops[0]!.declaration},'notAccepted']]);
        assert.equal(index.incoming(ops[1]!.declaration).length,0);
    }
    const semantic=result.rootAnalysis.semanticContext!;
    const invalid=semantic.calls.model.calls.find(c=>c.form==='operator' && c.validation==='notAccepted')!;
    const valid=semantic.calls.model.calls.find(c=>c.form==='operator' && c.validation==='accepted')!;
    // Expression types are only stored for successful semantic evaluation.
    const resultSites=[...semantic.expressionTypes.keys()].flatMap(n=> 'operator' in n ? [n.operator] : []);
    assert.ok(resultSites.includes(valid.site));
    assert.ok(!resultSites.includes(invalid.site));
});

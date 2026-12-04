// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import type { AnalysisResult } from '../../validation/analysisResult';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import type { Position } from 'vscode-languageserver';
import { CallHierarchyProvider } from '../callHierarchy';

const uri = 'file:///project/main.P';
const inc = 'file:///project/Body.INC';
const logger = {info() {}, warn() {}, error() {}};
function editor(text: string) {
    return {version: 1, getText: () => text,
        positionAt(offset: number): Position {
            const lines = text.slice(0, offset).split('\n');
            return {line: lines.length - 1, character: lines.at(-1)!.length};
        },
        offsetAt(p: Position): number {
            return text.split('\n').slice(0,p.line).reduce((n,line)=>n+line.length+1,0)+p.character;
        }};
}
async function fixture(body: string, includes: Record<string,string> = {}, transported = false) {
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;\n${body}\nMODEND;`;
    const docs = new Map(Object.entries({[uri]: text,...includes}).map(([u,t])=>[u,editor(t)]));
    const original = await new Validator(logger).analyze({uri,getText:()=>text} as Parameters<Validator['analyze']>[0], defaultSettings, {
        resolveIncludeUri(from,path) {return new URL(path,from).href;},
        resolveInclude(from,path) {const u=new URL(path,from).href;return includes[u]===undefined?null:{uri:u,getText:()=>includes[u]!};}
    });
    const roundtrip = () => decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    let result: AnalysisResult | undefined = transported ? roundtrip() : original;
    let selected = 0;
    const occurrences = (u: string) => result?.includeOccurrences.filter(o=>o.sourceUri===u) ?? [];
    const registry = {
        get(u: string) {return docs.get(u) ?? null;},
        getAnalysisResult(u: string,v: number) {return u===uri && v===1 ? result : undefined;},
        getAnalysisResultForSource(u: string,v: number) {return v===1 && (u===uri || occurrences(u)[selected]) ? result : undefined;},
        getSelectedIncludeContextOption(u: string) {const occurrence=occurrences(u)[selected];return occurrence && {unitUri:uri,occurrence};},
        hasRepeatedSourceOccurrences(u: string) {return occurrences(u).length>1;}
    } as unknown as DocumentRegistry;
    const provider = new CallHierarchyProvider(registry);
    const at = (needle: string, delta=0, u=uri) => {
        const doc=docs.get(u)!;
        const start=doc.getText().indexOf(needle);
        assert.ok(start>=0,needle);
        return doc.positionAt(start+delta);
    };
    const prepare = (needle: string, delta=0,u=uri) => provider.prepare(u,at(needle,delta,u));
    return {original,provider,at,prepare, select(i: number){selected=i;}, replace(){result=roundtrip();}, invalidate(){result=undefined;}};
}

for (const transported of [false,true]) {
    const mode=transported?'worker':'local';
    test(`call hierarchy groups static call attempts, recursion and local SPC/PROC (${mode})`,async()=>{
        const f=await fixture(`SPC P PROC; SPC External PROC GLOBAL;
Runner: TASK; CALL P; CALL P; END;
P: PROC; CALL P; CALL External; END;`,{},transported);
        const [p]=f.prepare('SPC P',4); assert.ok(p);
        const [fromCall]=f.prepare('CALL P',5); assert.deepEqual(fromCall,p);
        assert.deepEqual(f.prepare('P: PROC',1),[p]);
        assert.equal(p.selectionRange.start.line,3);
        const incoming=f.provider.incoming(p);
        assert.deepEqual(incoming.map(c=>[c.from.name,c.fromRanges.length]),[['Runner',2],['P',1]]);
        const outgoing=f.provider.outgoing(p);
        assert.deepEqual(outgoing.map(c=>c.to.name),['P','External']);
        assert.deepEqual(f.provider.outgoing(outgoing[1]!.to),[]);
        assert.equal(f.provider.incoming(outgoing[1]!.to)[0]?.from.name,'P');
        const runner=incoming[0]!.from;
        assert.deepEqual(f.provider.outgoing(runner)[0]?.fromRanges,incoming[0]!.fromRanges);
        assert.deepEqual(f.provider.incoming(runner),[]);
    });
    test(`operator overload identity and address transfers are preserved (${mode})`,async()=>{
        const f=await fixture(`TYPE Pair STRUCT[Value FIXED]; DCL X Pair; DCL N FIXED(15); DCL W FIXED(31);
DCL R REF PROC RETURNS(FIXED); F: PROC RETURNS(FIXED); RETURN(1); END;
OPERATOR +(A INV Pair IDENT,B FIXED(15)) RETURNS(Pair); RETURN(A); END;
OPERATOR +(A INV Pair IDENT,B FIXED(31)) RETURNS(Pair); RETURN(A); END;
Runner: TASK; R=F; N=F(); N=R(); X=X + N; X=X + W; W=W+W; END;`,{},transported);
        const [a]=f.prepare('X=X + N',4);const [b]=f.prepare('X=X + W',5);
        assert.ok(a && b);assert.notDeepEqual(a.data,b.data);
        assert.match(a.detail ?? '',/FIXED\(15\)/); assert.match(b.detail ?? '',/FIXED\(31\)/);
        assert.equal(f.provider.incoming(a)[0]?.fromRanges.length,1);
        assert.equal(f.provider.incoming(b)[0]?.fromRanges.length,1);
        assert.deepEqual(f.prepare('W=W+W',3),[]);
        const [r]=f.prepare('Runner:');assert.ok(r);
        const outgoing=f.provider.outgoing(r);
        assert.deepEqual(outgoing.map(c=>c.to.name),['F','OPERATOR +','OPERATOR +']);
        const [func]=f.prepare('R=F',2);assert.ok(func);
        assert.equal(f.provider.incoming(func)[0]?.fromRanges.length,1);
    });
    test(`cross-file call sites never fabricate caller ranges (${mode})`,async()=>{
        const f=await fixture(`P: PROC; END; Runner: TASK; CALL P;\n#include "Body.INC"\nEND;`,{[inc]:'CALL P;\n'},transported);
        const [p]=f.prepare('CALL P',5,inc);assert.ok(p);
        const [runner]=f.prepare('Runner:');assert.ok(runner);
        const [incoming]=f.provider.incoming(p);const [outgoing]=f.provider.outgoing(runner);
        assert.ok(incoming && outgoing);assert.equal(incoming.from.uri,uri);
        assert.equal(incoming.fromRanges.length,1);assert.deepEqual(incoming.fromRanges,outgoing.fromRanges);
        assert.match(incoming.from.detail??'',/1 call site/);assert.match(outgoing.to.detail??'',/1 call site/);
    });
    test(`repeated include executions are pinned; obsolete generations fail closed (${mode})`,async()=>{
        const f=await fixture(`TYPE Pair STRUCT[Value FIXED]; P: PROC; END;
#define Prec "FIXED(31)"
#include "Body.INC"
#undef Prec
#define Prec "FIXED(15)"
#include "Body.INC"
#undef Prec
A: PROC; DCL X Pair; DCL W FIXED(31); X=X+W; END;
B: PROC; DCL X Pair; DCL N FIXED(15); X=X+N; END;`,{[inc]:'OPERATOR +(A INV Pair IDENT,B Prec) RETURNS(Pair); CALL P; RETURN(A); END;\n'},transported);
        const [a]=f.prepare('OPERATOR +',9,inc);assert.ok(a);
        f.select(1);
        const [b]=f.prepare('OPERATOR +',9,inc);assert.ok(b);assert.notDeepEqual(a.data,b.data);
        assert.equal(f.provider.incoming(a)[0]?.from.name,'A');
        assert.equal(f.provider.incoming(b)[0]?.from.name,'B');
        assert.equal(f.provider.outgoing(a)[0]?.to.name,'P');
        assert.equal(f.provider.outgoing(a)[0]?.fromRanges.length,1);
        f.replace();assert.deepEqual(f.provider.outgoing(a),[]);
        const [fresh]=f.prepare('OPERATOR +',9,inc);assert.ok(fresh);
        assert.notDeepEqual(fresh.data,b.data);assert.deepEqual(f.provider.incoming(b),[]);
        f.invalidate();assert.deepEqual(f.provider.outgoing(fresh),[]);
    });
}

test('malformed hierarchy items are rejected and failed static calls remain navigable',async()=>{
    const f=await fixture(`P: PROC(X FIXED); END; Runner: TASK; CALL P; END;`);
    const [p]=f.prepare('P: PROC');assert.ok(p);
    assert.equal(f.provider.incoming(p).length,1);
    assert.match(f.provider.incoming(p)[0]?.from.detail ?? '', /invalid call attempt/);
    const {data: _data, ...withoutData} = p;
    assert.deepEqual(f.provider.incoming(withoutData),[]);
    assert.deepEqual(f.provider.outgoing({...p,data:{ordinal:-1}}),[]);
    assert.deepEqual(f.provider.incoming({...p,uri:inc}),[]);
});

test('a relationship with only included call sites survives without false ranges',async()=>{
    const f=await fixture(`P: PROC; END; Runner: TASK;\n#include "Body.INC"\nEND;`,{[inc]:'CALL P;\n'},true);
    const [p]=f.prepare('CALL P',5,inc);assert.ok(p);
    const [incoming]=f.provider.incoming(p);assert.ok(incoming);
    assert.equal(incoming.from.name,'Runner');
    assert.deepEqual(incoming.fromRanges,[]);
    assert.match(incoming.from.detail??'',/1 call site/);
    const [outgoing]=f.provider.outgoing(incoming.from);assert.ok(outgoing);
    assert.equal(outgoing.to.name,'P');assert.deepEqual(outgoing.fromRanges,[]);
});

test('macro name takes precedence over a generated procedure name',async()=>{
    const f=await fixture(`P: PROC; END;\n#define Invoke "P"\nRunner: TASK; CALL Invoke; END;`,{},true);
    assert.deepEqual(f.prepare('CALL Invoke',5),[]);
    const [p]=f.prepare('P: PROC');assert.ok(p);
    assert.equal(f.provider.incoming(p)[0]?.from.name,'Runner');
});

for (const transported of [false,true]) test(`declaration order across repeated includes determines call hierarchy (${transported?'worker':'local'})`,async()=>{
    const f=await fixture(`TYPE Pair STRUCT[Value FIXED];
#define Prec "FIXED(7)"
#include "Body.INC"
#undef Prec
#define Prec "FIXED(15)"
#include "Body.INC"
#undef Prec
Runner: TASK; DCL X Pair; DCL N FIXED(15); X=X+N; END;`,{[inc]:'OPERATOR +(A INV Pair IDENT,B Prec) RETURNS(Pair); RETURN(A); END;\n'},transported);
    assert.equal(f.original.hasErrors(),false);
    const [first]=f.prepare('OPERATOR +',9,inc);assert.ok(first);
    f.select(1);
    const [second]=f.prepare('OPERATOR +',9,inc);assert.ok(second);
    assert.notDeepEqual(first.data,second.data);
    const [site]=f.prepare('X=X+N',3);assert.deepEqual(site,first);
    assert.equal(f.provider.incoming(first)[0]?.from.name,'Runner');
    assert.deepEqual(f.provider.incoming(second),[]);
    const [runner]=f.prepare('Runner:');assert.ok(runner);
    assert.deepEqual(f.provider.outgoing(runner).map(c=>c.to),[first]);
});

for (const transported of [false,true]) test(`rejected operator attempts retain the selected hierarchy target (${transported?'worker':'local'})`,async()=>{
    const f=await fixture(`TYPE Pair STRUCT[Value FIXED]; DCL X Pair; DCL N FIXED;
OPERATOR +(A INV Pair IDENT,B FIXED IDENT) RETURNS(Pair); RETURN(A); END;
OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
Runner: TASK; X=X+N; X=X+1; END;`,{},transported);
    const [valid]=f.prepare('X=X+N',3);
    const [invalid]=f.prepare('X=X+1',3);
    assert.ok(valid && invalid);
    assert.deepEqual(invalid,valid);
    assert.match(valid.detail??'',/FIXED IDENT/);
    const [incoming]=f.provider.incoming(invalid);
    assert.ok(incoming);
    assert.equal(incoming.fromRanges.length,2);
    assert.match(incoming.from.detail??'',/1 invalid call attempt/);
    const [runner]=f.prepare('Runner:');assert.ok(runner);
    const [outgoing]=f.provider.outgoing(runner);
    assert.ok(outgoing);
    assert.deepEqual(outgoing.to.data,valid.data);
    assert.match(outgoing.to.detail??'',/1 invalid call attempt/);
    assert.equal(f.provider.outgoing(runner).length,1);
});

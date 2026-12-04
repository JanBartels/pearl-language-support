// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstLookupResultDocumentationProvider } from '../../documentation/astLookupResultDocumentationProvider';
import { mapToOriginalLocation, type SourceOffset } from '../../core/sourceOffset';
import { SourceHighlightAttribute, SourceHighlightKind } from '../../semantic/sourceHighlight';
import { defaultSettings } from '../../settings/pearlSettings';
import { Validator } from '../../validation/validator';
import type { AnalysisResult } from '../../validation/analysisResult';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { lookupDefinitionTarget } from '../definitionTarget';
import { definitionTargetNavigationContext } from '../definitionNavigationContext';
import { findReferences } from '../findReferences';
import { createDocumentHighlights } from '../createDocumentHighlights';

const uri = 'file:///project/main.P';
const inc = 'file:///project/OPS.INC';
const header = 'P=MPC603; SC=2000; MODULE M; PROBLEM;\n';
const logger = { info() {}, warn() {}, error() {} };
const declarations = `OPERATOR +(A INV Pair IDENT,B FIXED(31)) RETURNS(Pair); RETURN(A); END;
OPERATOR +(A INV Pair IDENT,B FIXED(15)) RETURNS(Pair); RETURN(A); END;
OPERATOR -(A INV Pair IDENT,B FIXED(31)) RETURNS(Pair); RETURN(A); END;`;
async function analyze(body: string, includes: Record<string,string> = {}) {
    const text = header + body + '\nMODEND;';
    const files: Record<string,string> = { [uri]: text, ...includes };
    const resolver = {
        resolveIncludeUri(from: string, path: string) { return new URL(path, from).href; },
        resolveInclude(from: string, path: string) {
            const target = new URL(path, from).href;
            const content = includes[target];
            return content === undefined ? null : {uri:target, getText:()=>content};
        }
    };
    const result = await new Validator(logger).analyze({uri,getText:()=>text} as Parameters<Validator['analyze']>[0], defaultSettings, resolver);
    // Minimal editor mapping: these tests exercise real compiler data and the
    // same navigation functions as the server, without a VS Code dependency.
    const registry = {get(candidate: string) {
        const source = files[candidate];
        if (source === undefined) return null;
        return {
            getText: () => source,
            positionAt(offset: number) {
                const lines = source.slice(0,offset).split('\n');
                return {line:lines.length-1,character:lines.at(-1)!.length};
            },
            offsetAt(position: {line:number;character:number}) {
                return source.split('\n').slice(0,position.line).reduce((n,line)=>n+line.length+1,0)+position.character;
            }
        };
    }} as unknown as DocumentRegistry;
    return {result, text, registry};
}
function hover(result: AnalysisResult, position: SourceOffset): string | undefined {
    const a = result.rootAnalysis;
    const lookup = a.ast.lookupSourceValue(position);
    return lookup && AstLookupResultDocumentationProvider.getDocumentation(lookup,a.semanticContext,a.callSignatures);
}
function at(text: string, substring: string, delta = 0): SourceOffset {
    const offset = text.indexOf(substring);
    assert.ok(offset >= 0,substring);
    return {uri,offset:offset+delta};
}
function definition(result: AnalysisResult, position: SourceOffset) {
    return lookupDefinitionTarget(result,position,undefined,undefined,false);
}

for (const transported of [false,true]) test(`operator hover, definitions, references and highlighting (${transported?'worker roundtrip':'local'})`,async()=>{
    const f = await analyze(`TYPE Pair STRUCT[Value FIXED];\n${declarations}
Use: PROC; DCL X Pair; DCL W FIXED(31); DCL N FIXED(15);
X=X+W; X=X+N; X=X-W; X=X+W; W=W+W; END;`);
    assert.equal(f.result.hasErrors(),false,[...f.result.problems].map(p=>p.message).join('\n'));
    const wire = encodeAnalysisResult(f.result);
    const result = transported ? decodeAnalysisResult(structuredClone(wire)) : f.result;
    const a = result.rootAnalysis;
    const index = a.semanticContext!.operators;
    assert.equal(index.declarations.size,3);
    assert.equal(index.bindings.size,4);
    if (transported) assert.deepEqual(encodeAnalysisResult(result),wire);
    const wide = at(f.text,'X+W',1), narrow = at(f.text,'X+N',1), subtract = at(f.text,'X-W',1), standard = at(f.text,'W+W',1);
    const groups = index.occurrences;
    const wideName = groups[0]!.declaration;
    const narrowName = groups[1]!.declaration;
    const subtractName = groups[2]!.declaration;
    for (const [site,name,signature] of [[wide,wideName,'FIXED(31)'],[narrow,narrowName,'FIXED(15)'],[subtract,subtractName,'OPERATOR -']] as const) {
        const lookup = a.ast.lookupSourceValue(site)!;
        assert.equal(index.lookup(lookup.element)?.name,name);
        assert.deepEqual(definition(result,site),{kind:'semantic',definition:name});
        const markdown = hover(result,site)!;
        assert.ok(markdown.includes(signature));
        assert.ok(markdown.includes('A INV Pair IDENT'));
        assert.ok(markdown.includes('RETURNS(Pair)'));
        assert.doesNotMatch(markdown, /\*\*Expression type:\*\*/);
    }
    assert.equal(definition(result,standard),undefined);
    assert.equal(lookupDefinitionTarget(result,standard,{uri,offset:standard.offset-1},undefined,false),undefined);
    assert.match(hover(result,standard)!,/Dyadic operator/);
    assert.doesNotMatch(hover(result,standard)!,/User-defined operator/);
    const refs = (p:SourceOffset,includeDeclaration:boolean)=>findReferences(a,uri,f.registry.get(uri)!.positionAt(p.offset),includeDeclaration,f.registry);
    assert.equal(refs(wide,false).length,2);
    assert.equal(refs(wide,true).length,3);
    assert.equal(refs(narrow,true).length,2);
    assert.equal(refs(subtract,true).length,2);
    assert.equal(refs(standard,true).length,0);
    const loc = mapToOriginalLocation(wideName.location!);
    assert.deepEqual(refs({uri,offset:loc.span.start},true),refs(wide,true));
    assert.match(hover(result,{uri,offset:loc.span.start})!,/FIXED\(31\)/);
    assert.ok(a.sourceHighlights.some(h=>h.element===wideName && h.kind===SourceHighlightKind.Operator && h.attributes?.includes(SourceHighlightAttribute.Declaration)));
    assert.ok(a.sourceHighlights.some(h=>h.element===a.ast.lookupSourceValue(wide)!.element && h.kind===SourceHighlightKind.Operator));
    assert.ok(!a.semanticContext!.bindings.has(wideName));
});

for (const transported of [false,true]) test(`first matching operator owns navigation; later declaration stays unused (${transported?'worker':'local'})`,async()=>{
    const f=await analyze(`TYPE Pair STRUCT[Value FIXED];
OPERATOR +(A INV Pair IDENT,B FIXED(7)) RETURNS(Pair); RETURN(A); END;
OPERATOR +(A INV Pair IDENT,B FIXED(15)) RETURNS(Pair); RETURN(A); END;
Use: PROC; DCL X Pair; DCL N FIXED(15); X=X+N; END;`);
    assert.equal(f.result.hasErrors(),false);
    const result=transported?decodeAnalysisResult(structuredClone(encodeAnalysisResult(f.result))):f.result;
    const p=at(f.text,'X+N',1);
    const index=result.rootAnalysis.semanticContext!.operators;
    assert.equal(index.bindings.size,1);
    const [first,second]=index.occurrences;
    assert.ok(first && second);
    assert.deepEqual(definition(result,p),{kind:'semantic',definition:first.declaration});
    assert.match(hover(result,p)!,/FIXED\(7\)/);
    assert.equal(first.references.length,1);
    assert.equal(second.references.length,0);
});

test('repeated includes preserve operator declaration identity and select the correct execution',async()=>{
    const body=`OPERATOR +(A INV Pair IDENT,B Prec) RETURNS(Pair); RETURN(A); END;\n`;
    const f=await analyze(`TYPE Pair STRUCT[Value FIXED];
#define Prec "FIXED(31)"
#include "OPS.INC"
#undef Prec
#define Prec "FIXED(15)"
#include "OPS.INC"
#undef Prec
Use: PROC; DCL X Pair; DCL W FIXED(31); DCL N FIXED(15);
X=X+W; X=X+N; END;`,{[inc]:body});
    assert.equal(f.result.hasErrors(),false,[...f.result.problems].map(p=>p.message).join('\n'));
    const result=decodeAnalysisResult(structuredClone(encodeAnalysisResult(f.result)));
    const a=result.rootAnalysis;
    const groups=a.semanticContext!.operators.occurrences;
    const executions=result.includeOccurrences.filter(o=>o.sourceUri===inc);
    assert.equal(groups.length,2);
    assert.equal(executions.length,2);
    assert.notEqual(groups[0]!.declaration,groups[1]!.declaration);
    const offset=body.indexOf('+');
    const cursor=f.registry.get(inc)!.positionAt(offset);
    assert.deepEqual(findReferences(a,inc,cursor,true,f.registry),[]);
    assert.equal(a.semanticContext!.operators.lookupAt({uri:inc,offset}),undefined);
    assert.equal(lookupDefinitionTarget(result,{uri:inc,offset},undefined,undefined,true),undefined);
    for(let i=0;i<executions.length;i++) {
        const execution=executions[i]!;
        const p:SourceOffset={uri:inc,offset,occurrenceSpan:execution.expandedSpan,...(execution.source?{occurrenceSource:execution.source}:{})};
        const use=at(f.text,i===0?'X+W':'X+N',1);
        const target=definition(result,use);
        assert.deepEqual(target,{kind:'semantic',definition:groups[i]!.declaration});
        assert.match(hover(result,p)!,i===0?/FIXED\(31\)/:/FIXED\(15\)/);
        const refs=findReferences(a,inc,cursor,true,f.registry,undefined,execution.expandedSpan,execution.source);
        assert.equal(refs.length,2);
        assert.equal(definitionTargetNavigationContext(result,target,{textDocument:{uri},position:f.registry.get(uri)!.positionAt(use.offset),targetUri:inc,targetStart:cursor},f.registry)?.occurrenceId,execution.id);
    }
});

test('transport rejects missing operator targets instead of rebuilding a binding by spelling',async()=>{
    const f=await analyze(`TYPE Pair STRUCT[Value FIXED];\n${declarations}\nUse: PROC; DCL X Pair; DCL W FIXED(31); X=X+W; END;`);
    const wire=encodeAnalysisResult(f.result);
    const entry=wire.analyses[0]!;
    const context=entry.semantic.context;
    const [site]=context.operatorBindings[0]!;
    const broken={...wire, analyses:[{...entry,semantic:{...entry.semantic,context:{...context,operatorBindings:[[site,site] as const]}}}]};
    assert.throws(()=>decodeAnalysisResult(broken),/Unknown operator binding target/);
});

for (const transported of [false,true]) test(`comparison operator navigation at both cursor edges (${transported?'worker roundtrip':'local'})`,async()=>{
    const body = `OPERATOR <(Pos INV Pair IDENT, Ofs FIXED(31)) RETURNS(BIT); RETURN('1'B); END;
Use: PROC; DCL Pos Pair; DCL N FIXED(31);
IF Pos < 0(31) THEN N=1; FIN;
IF Pos<N THEN N=2; FIN;
IF N < 0(31) THEN N=3; FIN;
END;`;
    const f=await analyze(`TYPE Pair STRUCT[Value FIXED];\n#include "OPS.INC"`,{[inc]:body});
    assert.equal(f.result.hasErrors(),false,[...f.result.problems].map(p=>p.message).join('\n'));
    const result=transported?decodeAnalysisResult(structuredClone(encodeAnalysisResult(f.result))):f.result;
    const a=result.rootAnalysis;
    const execution=result.includeOccurrences.find(o=>o.sourceUri===inc)!;
    const offset=body.indexOf('Pos < 0(31)')+4;
    const position:SourceOffset={uri:inc,offset,occurrenceSpan:execution.expandedSpan,...(execution.source?{occurrenceSource:execution.source}:{})};
    const after={...position,offset:offset+1};
    const declaration=a.semanticContext!.operators.occurrences[0]!.declaration;
    const target=(p:SourceOffset)=>lookupDefinitionTarget(result,p,undefined,execution.id,false);
    assert.deepEqual(target(position),{kind:'semantic',definition:declaration});
    assert.deepEqual(target(after),target(position));
    assert.match(hover(result,position)!,/OPERATOR </);
    const refs=(p:SourceOffset)=>findReferences(a,inc,f.registry.get(inc)!.positionAt(p.offset),true,f.registry,undefined,execution.expandedSpan,execution.source);
    assert.equal(refs(position).length,3);
    assert.deepEqual(refs(after),refs(position));
    // The following operand has priority over the preceding operator.
    const adjacent={...position,offset:body.indexOf('Pos<N')+4};
    assert.equal(target(adjacent)?.kind,'semantic');
    assert.notDeepEqual(target(adjacent),target(position));
    // No navigation target is invented at an intrinsic comparison.
    const standard={...position,offset:body.indexOf('N < 0(31)')+2};
    assert.equal(target(standard),undefined);
    assert.equal(target({...standard,offset:standard.offset+1}),undefined);
});


for (const transported of [false, true]) test(`comparison aliases retain operator navigation (${transported ? 'worker roundtrip' : 'local'})`, async () => {
    const f = await analyze(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR /=(A INV Pair IDENT,B INV Pair IDENT) RETURNS(BIT); RETURN(A.Value/=B.Value); END;
        OPERATOR ==(A INV Pair IDENT,B INV Pair IDENT) RETURNS(BIT); RETURN(A.Value==B.Value); END;
        Use: PROC; DCL X Pair; DCL N FIXED; DCL Flag BIT;
        Flag=X NE X; Flag=X /= X; Flag=X EQ X; Flag=N NE N; END;`);
    assert.equal(f.result.hasErrors(), false);
    const result = transported ? decodeAnalysisResult(structuredClone(encodeAnalysisResult(f.result))) : f.result;
    const a = result.rootAnalysis;
    const [ne, eq] = a.semanticContext!.operators.occurrences;
    assert.equal(ne!.declaration.value, '/=');
    assert.equal(eq!.declaration.value, '==');
    assert.deepEqual(ne!.references.map(site => site.value), ['NE', '/=']);
    assert.deepEqual(eq!.references.map(site => site.value), ['EQ']);
    const alias = at(f.text, 'X NE X', 2), symbol = at(f.text, 'X /= X', 2);
    assert.equal(a.ast.lookupSourceValue(alias)!.element.value, 'NE');
    assert.deepEqual(definition(result, alias), {kind:'semantic', definition:ne!.declaration});
    assert.deepEqual(definition(result, symbol), definition(result, alias));
    assert.match(hover(result, alias)!, /OPERATOR \/=/);
    assert.deepEqual(definition(result, at(f.text, 'X EQ X', 2)), {kind:'semantic', definition:eq!.declaration});
    const refs = (p:SourceOffset) => findReferences(a, uri, f.registry.get(uri)!.positionAt(p.offset), true, f.registry);
    assert.equal(refs(alias).length, 3);
    assert.deepEqual(refs(alias), refs(symbol));
    const intrinsic = at(f.text, 'N NE N', 2);
    assert.equal(definition(result, intrinsic), undefined);
    assert.equal(refs(intrinsic).length, 0);
    assert.doesNotMatch(hover(result, intrinsic)!, /User-defined operator/);
});

for (const transported of [false,true]) test(`rejected operator application remains navigable (${transported?'worker':'local'})`,async()=>{
    const f=await analyze(`TYPE Pair STRUCT[Value FIXED];
OPERATOR +(A INV Pair IDENT,B FIXED IDENT) RETURNS(Pair); RETURN(A); END;
OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
Use: PROC; DCL X Pair; DCL N FIXED; X=X+N; X=X+1; END;`);
    assert.equal(f.result.hasErrors(),true);
    const result=transported?decodeAnalysisResult(structuredClone(encodeAnalysisResult(f.result))):f.result;
    const position=at(f.text,'X+1',1);
    const semantic=result.rootAnalysis.semanticContext!;
    const [first,second]=[...semantic.operators.declarations.keys()];
    assert.deepEqual(definition(result,position),{kind:'semantic',definition:first});
    assert.match(hover(result,position)!,/B FIXED IDENT/);
    assert.doesNotMatch(hover(result,position)!,/\*\*Expression type:\*\*/);
    assert.equal(semantic.operators.occurrences.find(g=>g.declaration===second)?.references.length,0);
    const a = result.rootAnalysis;
    const cursor = f.registry.get(uri)!.positionAt(position.offset);
    const refs = findReferences(a,uri,cursor,true,f.registry);
    assert.equal(refs.length,3);
    const highlights = createDocumentHighlights(a,uri,cursor,f.registry);
    assert.deepEqual(highlights.map(h => h.range),refs.map(r => r.range));
    assert.ok(highlights.every(h => h.kind === 1));
    const goodCursor = f.registry.get(uri)!.positionAt(at(f.text,'X+N',1).offset);
    assert.deepEqual(createDocumentHighlights(a,uri,goodCursor,f.registry),highlights);
});

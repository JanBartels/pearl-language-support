// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { Parser } from '../../parser/parser';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { SemanticAnalyzer } from '../../semantic/semanticAnalyzer';
import { CompilerSource } from '../../source/compilerSource';
import { ExpandedSourceBuilder } from '../../source/expandedSource';
import { FileSource } from '../../source/fileSource';
import { decodeSourceGraph, encodeSourceGraph } from '../../utility/transport/sourceGraphTransport';
import { SnapshotIncludeSourceResolver } from '../../utility/snapshotIncludeSourceResolver';
import { CompilerIncludeManager } from '../compilerIncludeManager';
import { findIncludeOccurrenceIdAt, includeOccurrenceId, lookupIncludeTarget } from '../includeOccurrence';
import { Analysis, collectBlockComments } from '../../validation/analysis';
import { AstFoldingCollector } from '../../ast/astFoldingCollector';
import { FoldingRegionCollection } from '../../folding/foldingRegionCollection';
import { CompilerControlAnalyzer } from '../../semantic/compilerControlAnalyzer';
import { AnalysisResult } from '../../validation/analysisResult';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { ConditionalStack } from '../conditionalStack';
import type { IncludeSourceResolver } from '../includeSourceResolver';
import { InternalPreprocessor } from '../internalPreprocessor';
import { MacroTable } from '../macroTable';
import { Preprocessor } from '../preprocessor';
import { PreprocessorContext } from '../preprocessorContext';
import { PreprocessorConditionalBlockCollection } from '../preprocessorConditionalBlockCollection';
import { PreprocessorConditionalBlockStack } from '../preprocessorConditionalBlockStack';

const logger = { info() {}, warn() {}, error() {} };
const rootUri = 'file:///project/main.P';
const uri = (path: string) => new URL(path, rootUri).href;

function compile(text: string, files: Record<string,string>, options: { external?: boolean; uriLookup?: boolean; resolver?: IncludeSourceResolver } = {}) {
    const root = new FileSource(rootUri, text);
    const calls: [string,string][] = [];
    const targets: [string,string][] = [];
    const resolve = (from: string, path: string) => new URL(path, from).href;
    const resolver: IncludeSourceResolver = options.resolver ?? {
        resolveInclude(from, path) {
            calls.push([from,path]);
            const target = resolve(from,path);
            const body = files[target];
            return body === undefined ? null : { uri: target, getText: () => body };
        },
        ...(options.uriLookup === false ? {} : { resolveIncludeUri(from: string, path: string) {
            targets.push([from,path]);
            return resolve(from,path);
        }})
    };
    const externalProblems = new ProblemCollection();
    const context = new PreprocessorContext(resolver, new MacroTable(), new ConditionalStack(), new PreprocessorConditionalBlockStack());
    const expanded = options.external
        ? Preprocessor.createExpanded(new Lexer(root, externalProblems, logger).tokenize(), root,
            context,
            externalProblems, [], new PreprocessorConditionalBlockCollection(), logger).source
        : (()=>{ const builder = new ExpandedSourceBuilder(root); builder.appendOriginal({ source: root, span: { start: 0, end: root.length } }); return builder.build(); })();
    const source = new CompilerSource(expanded);
    const problems = new ProblemCollection();
    const lexical = new ProblemCollection();
    const early = new EarlySemanticPass();
    const manager = new CompilerIncludeManager(source, resolver, problems, context);
    const receiver = new InternalPreprocessor(early, problems, logger, manager);
    const stream = new LexerTokenStream(source, lexical, logger, receiver);
    const ast = new Parser(stream, problems, logger, early, receiver).parse();
    receiver.finish();
    source.seal();
    const semantic = new SemanticAnalyzer().analyzeWithState(ast, early.finish());
    return { source, root, expanded, problems, lexical, externalProblems, semantic, calls, targets, ast, context, comments: collectBlockComments(stream.comments), metadata: manager.result,
        constants: new Map([...semantic.namedConstantValues].map(([symbol,value])=>[symbol.name.value,{symbol,value}])) };
}
function clean(f: ReturnType<typeof compile>) {
    assert.deepEqual([...f.externalProblems,...f.lexical,...f.problems].map(p=>p.message),[]);
    assert.deepEqual(f.semantic.diagnostics,[]);
}
function value(f: ReturnType<typeof compile>, name: string) {
    const v=f.constants.get(name)?.value;
    assert.ok(v && 'value' in v, name);
    return v.value;
}

const header = 'P=MPC603; SC=2000;\nMODULE M; PROBLEM;\n';

test('compiler INCLUDE resolves nested paths relative to their file and shares the enclosing semantic scope',()=>{
    const f=compile(header+'#DEFINE Base = 3;\n#INCLUDE sub/A.INC SETLINE=99;\nDCL Last INV FIXED INIT(B+C);\nMODEND;',{
        [uri('sub/A.INC')]: '#DEFINE B = Base * 2;\n#INCLUDE ../B.INC;\n#DEFINE C = D + 1;',
        [uri('B.INC')]: '#DEFINE D = B + 1;'
    });
    clean(f);
    assert.deepEqual(f.calls,[[rootUri,'sub/A.INC'],[uri('sub/A.INC'),'../B.INC']]);
    assert.equal(value(f,'Last'),14n);
    assert.equal(value(f,'D'),7n);
    const b=f.constants.get('B')!.symbol.name;
    const d=f.constants.get('D')!.symbol.name;
    const c=f.constants.get('C')!.symbol.name;
    assert.equal(b.lexicalLocation?.source,f.source);
    assert.equal(d.location?.source.uri,uri('B.INC'));
    assert.equal(d.location?.source.text,'#DEFINE D = B + 1;');
    assert.ok(b.lexicalLocation!.span.start < d.lexicalLocation!.span.start);
    assert.ok(d.lexicalLocation!.span.start < c.lexicalLocation!.span.start);
    assert.equal(f.expanded.text,f.root.text);
});

test('compiler INCLUDE executes before MODULE and within a procedure without creating a scope',()=>{
    const f=compile('#INCLUDE A;\n'+header+'P: PROC;\n#INCLUDE Local;\nRETURN; END;\n#DEFINE Outer = Root + 1;\nMODEND;',{
        [uri('A')]: '#DEFINE Root = 10;', [uri('Local')]: '#DEFINE LocalValue = Root * 2;\n'
    });
    clean(f);
    assert.equal(value(f,'Root'),10n); assert.equal(value(f,'LocalValue'),20n); assert.equal(value(f,'Outer'),11n);
    assert.notEqual(f.constants.get('Root')!.symbol.declarationScope,f.constants.get('LocalValue')!.symbol.declarationScope);
});

test('compiler INCLUDE at physical EOF and nested EOF preserves line separation and physical origins',()=>{
    for (const ending of ['', '\n', '\r\n', '\r']) {
        const f=compile('#INCLUDE A;'+ending,{
            [uri('A')]: '#INCLUDE B;', [uri('B')]: '#DEFINE Last = 42;'
        });
        clean(f);
        assert.equal(value(f,'Last'),42n);
        assert.equal(f.source.text,'#INCLUDE A;'+(ending||'\n')+'#INCLUDE B;\n#DEFINE Last = 42;\n');
        assert.equal(f.constants.get('Last')!.symbol.name.location?.source.text,'#DEFINE Last = 42;');
        const pads=f.source.originalFragments.filter(x=>x.mapping==='generated');
        assert.ok(pads.length>=2);
        assert.ok(pads.every(x=>x.text==='\n' && x.origin.span.start===x.origin.span.end));
        // Generated line boundaries also survive the existing Source transport.
        const decoded=decodeSourceGraph(structuredClone(encodeSourceGraph([f.source]))).roots[0]!;
        assert.equal(decoded.text,f.source.text);
        const name=f.constants.get('Last')!.symbol.name.lexicalLocation!;
        assert.equal(mapToOriginalLocation({source:decoded,span:name.span}).source.uri,uri('B'));
    }
});

test('a file ending with a line comment cannot consume the following parent line; standalone CR stays separate',()=>{
    const f=compile('#INCLUDE A;\n#INCLUDE B;\n\n#DEFINE Last = First + Second;\n',{
        [uri('A')]: '#DEFINE First = 1; ! final comment',
        [uri('B')]: '#INCLUDE C;\r', [uri('C')]: '#DEFINE Second = 2;'
    });
    clean(f);
    assert.equal(value(f,'Last'),3n);
    assert.deepEqual(f.calls,[[rootUri,'A'],[rootUri,'B'],[uri('B'),'C']]);
});

test('repeated compiler INCLUDEs create distinct FileSources; empty files do not consume depth',()=>{
    const f=compile('#INCLUDE Empty;\n#INCLUDE Same;\n#INCLUDE Same;\n#DEFINE Done = 1;',{
        [uri('Empty')]: '', [uri('Same')]: '! comment without newline'
    });
    clean(f);
    assert.deepEqual(f.calls,[[rootUri,'Empty'],[rootUri,'Same'],[rootUri,'Same']]);
    const instances=f.source.originalFragments.filter(x=>x.mapping==='direct' && x.origin.source.uri===uri('Same')).map(x=>x.origin.source);
    assert.equal(instances.length,2); assert.notEqual(instances[0],instances[1]);
    assert.equal(value(f,'Done'),1n);
});

test('compiler INCLUDE diagnoses direct and indirect recursion and resumes at the parent',()=>{
    for(const uriLookup of [true,false]) {
        const f=compile('#INCLUDE main.P;\n#INCLUDE A;\n#DEFINE Kept = 9;',{
            [rootUri]: '#INCLUDE main.P;', [uri('A')]: '#INCLUDE B;\n#DEFINE AValue = 2;',
            [uri('B')]: '#INCLUDE A;\n#INCLUDE ../project/main.P;\n#DEFINE BValue = 3;'
        },{uriLookup});
        assert.equal(f.problems.size(),3);
        assert.ok(f.problems.toArray().every(p=>/Recursive compiler INCLUDE/.test(p.message)));
        assert.equal(value(f,'Kept'),9n); assert.equal(value(f,'AValue'),2n); assert.equal(value(f,'BValue'),3n);
        assert.equal(f.calls.length,5);
        assert.equal(f.targets.length,0);
    }
});

test('compiler INCLUDE accepts exactly eight active levels and recovers after the ninth',()=>{
    const files: Record<string,string> = {};
    for(let i=1;i<=9;i++) files[uri('I'+i)] = `#INCLUDE I${i+1};\n#DEFINE V${i} = ${i};`;
    const f=compile('#INCLUDE I1;\n#INCLUDE Again;\n#DEFINE Done = 9;', {...files,[uri('Again')]:'#DEFINE AgainValue = 10;'});
    assert.equal(f.problems.size(),1);
    assert.match(f.problems.toArray()[0]!.message,/depth \(8\)/);
    assert.equal(f.calls.length,9); assert.equal(f.targets.length,0);
    assert.equal(value(f,'V8'),8n); assert.equal(f.constants.has('V9'),false);
    assert.equal(value(f,'AgainValue'),10n); assert.equal(value(f,'Done'),9n);
});

test('inactive and malformed compiler INCLUDEs make no resolver requests; missing files recover at next line',()=>{
    const f=compile('#IF 0;\n#INCLUDE Hidden;\n#FIN;\n#INCLUDE ;\n#INCLUDE Missing;\n#DEFINE Kept = 1;',{});
    assert.deepEqual(f.calls,[[rootUri,'Missing']]); assert.deepEqual(f.targets,[[rootUri,'Missing']]);
    assert.equal(f.problems.size(),2);
    const p=f.problems.toArray()[1]!;
    assert.match(p.message,/not found/); assert.equal(p.location.source.uri,rootUri);
    assert.equal(p.location.source.getText(p.location.span),'Missing');
    assert.equal(value(f,'Kept'),1n);
});

test('externally expanded paths reach internal resolver, but internally included text is not externally preprocessed',()=>{
    const f=compile('#define Path "sub/A"\n#define Number "123"\n#INCLUDE Path;\n',{
        [uri('sub/A')]: '#DEFINE Local = Number;\n#INCLUDE B;\n', [uri('sub/B')]: '#DEFINE Good = 7;'
    },{external:true});
    assert.deepEqual(f.calls,[[rootUri,'sub/A'],[uri('sub/A'),'B']]);
    assert.equal(f.constants.has('Local'),false);
    assert.ok(f.semantic.diagnostics.length>0);
    assert.equal(value(f,'Good'),7n);
    assert.match(f.source.text,/#DEFINE Local = Number;/);
});

test('externally expanded text has the compiler root as its relative path base',()=>{
    const f=compile('#include "sub/outer"\n#DEFINE EndValue = Inner + 1;',{
        [uri('sub/outer')]: '#INCLUDE inner;\n', [uri('inner')]: '#DEFINE Inner = 5;'
    },{external:true});
    clean(f);
    assert.deepEqual(f.calls,[[rootUri,'sub/outer'],[rootUri,'inner']]);
    assert.equal(value(f,'EndValue'),6n);
});


test('active internal INCLUDE shares constants and conditional state with the parent, including H03 ordering',()=>{
    const f=compile(header+`P: PROC;
DCL PcVal INV FIXED INIT(3);
#INCLUDE Local;
RETURN; END;
#INCLUDE Outer;
#IF PcVal == 9;
#INCLUDE Selected;
#ELSE;
#INCLUDE NotSelected;
#FIN;
MODEND;`,{
        [uri('Local')]: '#DEFINE LocalValue = PcVal;\n',
        [uri('Outer')]: '#DEFINE PcVal = 9;\n',
        [uri('Selected')]: '#IF PcVal == 9;\n#DEFINE Chosen = PcVal;\n#FIN;'
    });
    clean(f);
    assert.deepEqual(f.calls,[[rootUri,'Local'],[rootUri,'Outer'],[rootUri,'Selected']]);
    assert.equal(value(f,'LocalValue'),3n); assert.equal(value(f,'Chosen'),9n);
});

test('compiler include source transport rejects generated fragments other than anchored line separators',()=>{
    const f=compile('#INCLUDE A;', { [uri('A')]: '#DEFINE AValue = 1;' });
    clean(f);
    const wire=encodeSourceGraph([f.source]);
    const record=wire.nodes.find(n=>n.kind==='compiler')!;
    assert.ok(record.kind==='compiler');
    const index=record.fragments.findIndex(fragment=>fragment.mapping==='generated');
    assert.ok(index>=0);
    const invalid={...record,fragments:record.fragments.map((fragment,i)=>i===index?{...fragment,text:'X'}:fragment)};
    assert.throws(()=>decodeSourceGraph({...wire,nodes:wire.nodes.map(n=>n.id===record.id?invalid:n)}),/Invalid CompilerSource fragment/);
});


test('closed source snapshots replay active internal INCLUDEs and propagate uncaptured lookup errors',()=>{
    const text='#IF 0;\n#INCLUDE Uncaptured;\n#FIN;\n#INCLUDE A;\n#INCLUDE Missing;\n#DEFINE Last = AValue + 1;';
    const root={uri:rootUri,languageId:'pearl',version:1,text};
    const a={uri:uri('A'),languageId:'pearl',version:1,text:'#INCLUDE A;\n#DEFINE AValue = 2;'};
    const resolutions=[
        {includingUri:rootUri,includePath:'A',targetUri:a.uri,found:true},
        {includingUri:a.uri,includePath:'A',targetUri:a.uri,found:true},
        {includingUri:rootUri,includePath:'Missing',targetUri:uri('Missing'),found:false}
    ];
    const f=compile(text,{}, {resolver:new SnapshotIncludeSourceResolver(root,{sources:[a],resolutions})});
    assert.deepEqual(f.problems.toArray().map(p=>p.message),[
        "Recursive compiler INCLUDE 'A'.", "Compiler INCLUDE file not found: 'Missing'."
    ]);
    assert.equal(value(f,'Last'),3n);
    assert.throws(()=>compile(text,{}, {resolver:new SnapshotIncludeSourceResolver(root,{sources:[a],resolutions:resolutions.slice(0,2)})}),/Uncaptured include lookup/);
});


test('compiler include metadata retains nested internal execution spans and physical directive sites', () => {
    const text = '#INCLUDE A;\n#INCLUDE A;\n';
    const a = '#INCLUDE B SETLINE=10;\n';
    const f = compile(text, {[uri('A')]: a, [uri('B')]: '! comment'});
    clean(f);
    const {includeOccurrences: occurrences, includedSourceUris, watchedIncludeUris} = f.metadata;
    const outer = occurrences.filter(o => o.sourceUri === uri('A'));
    const inner = occurrences.filter(o => o.sourceUri === uri('B'));
    assert.equal(outer.length, 2); assert.equal(inner.length, 2);
    assert.deepEqual(includedSourceUris, [uri('A'), uri('B')]);
    assert.deepEqual(watchedIncludeUris, includedSourceUris);
    assert.notEqual(outer[0]!.source, outer[1]!.source);
    assert.notEqual(inner[0]!.source, inner[1]!.source);
    for (let i=0; i<2; i++) {
        const p = outer[i]!, c = inner[i]!;
        assert.equal(c.id, includeOccurrenceId(c.sites));
        assert.equal(includeOccurrenceId(c.sites.slice(0,-1)), p.id);
        assert.ok(p.expandedSpan.start <= c.expandedSpan.start);
        assert.ok(p.expandedSpan.end >= c.expandedSpan.end);
        assert.equal(f.source.getText(p.expandedSpan), a+'! comment\n');
        assert.equal(f.source.getText(c.expandedSpan), '! comment\n');
        assert.equal(lookupIncludeTarget(occurrences, rootUri, rootUri,
            i===0 ? text.indexOf('A;') : text.lastIndexOf('A;'))?.id,p.id);
        assert.equal(lookupIncludeTarget(occurrences, rootUri, uri('A'), a.indexOf('SETLINE'),p.id)?.id,c.id);
    }
    assert.ok(outer[0]!.expandedSpan.end < outer[1]!.expandedSpan.start);
});

test('external occurrences are remapped without changing the external result or stable IDs', () => {
    const f=compile(header+'#include "Before"\n#INCLUDE Insert;\n#include "After"\nMODEND;',{
        [uri('Before')]: '#DEFINE First = 1;\n', [uri('Insert')]: '#DEFINE Mid = 2;\n',
        [uri('After')]: '#DEFINE Last = 3;\n'
    },{external:true});
    clean(f);
    const before=f.context.includeOccurrences.find(o=>o.sourceUri===uri('Before'))!;
    const after=f.context.includeOccurrences.find(o=>o.sourceUri===uri('After'))!;
    const resultBefore=f.metadata.includeOccurrences.find(o=>o.id===before.id)!;
    const resultAfter=f.metadata.includeOccurrences.find(o=>o.id===after.id)!;
    assert.deepEqual(resultBefore.expandedSpan,before.expandedSpan);
    assert.equal(resultAfter.expandedSpan.start,after.expandedSpan.start+'#DEFINE Mid = 2;\n'.length);
    assert.equal(resultAfter.expandedSpan.end,after.expandedSpan.end+'#DEFINE Mid = 2;\n'.length);
    assert.equal(resultAfter.source,after.source);
    assert.equal(f.expanded.getText(after.expandedSpan),'#DEFINE Last = 3;\n');
    assert.equal(f.source.getText(resultAfter.expandedSpan),'#DEFINE Last = 3;\n');
    assert.deepEqual([...f.context.includedSourceUris],[uri('Before'),uri('After')]);
    assert.deepEqual(f.metadata.includedSourceUris,[uri('Before'),uri('After'),uri('Insert')]);
    const last=f.constants.get('Last')!.symbol.name;
    assert.equal(findIncludeOccurrenceIdAt(f.metadata.includeOccurrences,mapToOriginalLocation(last.location!).source.uri,last.lexicalLocation!.span),after.id);
});

test('internal include from repeated externally expanded headers retains the physical parent at EOF', () => {
    for (const ending of ['', '\n']) {
        const h='#INCLUDE Inner;'+ending;
        const f=compile('#include "sub/Outer"\n#include "sub/Outer"\n',{
            [uri('sub/Outer')]:h, [uri('Inner')]:'! inner\n'
        },{external:true});
        clean(f);
        assert.deepEqual(f.calls,[[rootUri,'sub/Outer'],[rootUri,'sub/Outer'],[rootUri,'Inner'],[rootUri,'Inner']]);
        const occurrences=f.metadata.includeOccurrences;
        const outer=occurrences.filter(o=>o.sourceUri===uri('sub/Outer'));
        const inner=occurrences.filter(o=>o.sourceUri===uri('Inner'));
        assert.equal(outer.length,2); assert.equal(inner.length,2);
        for (let i=0;i<2;i++) {
            assert.equal(inner[i]!.sites[1]!.includingUri,uri('sub/Outer'));
            assert.equal(lookupIncludeTarget(occurrences,rootUri,uri('sub/Outer'),h.indexOf('Inner'),outer[i]!.id)?.id,inner[i]!.id);
            assert.equal(outer[i]!.expandedSpan.end,inner[i]!.expandedSpan.end);
            assert.equal(f.source.getText(inner[i]!.expandedSpan),'! inner\n');
        }
        assert.notEqual(inner[0]!.id,inner[1]!.id);
        assert.ok(outer[0]!.expandedSpan.end <= outer[1]!.expandedSpan.start);
    }
});

test('successful empty and failed active includes distinguish contexts from watched paths', () => {
    const f=compile('#include "MissingExternal"\n#IF 0;\n#INCLUDE Hidden;\n#FIN;\n#INCLUDE Empty;\n#INCLUDE Missing;\n#INCLUDE Bad;\n#INCLUDE ;\n',{
        [uri('Empty')]:'', [uri('Bad')]:'#INCLUDE Bad;\n#INCLUDE ChildMissing;'
    },{external:true});
    assert.deepEqual(f.metadata.includedSourceUris,[uri('Empty'),uri('Bad')]);
    assert.deepEqual(f.metadata.watchedIncludeUris,[uri('MissingExternal'),uri('Empty'),uri('Missing'),uri('Bad'),uri('ChildMissing')]);
    assert.deepEqual(f.targets,[[rootUri,'MissingExternal'],[rootUri,'Missing'],[uri('Bad'),'ChildMissing']]);
    const empty=f.metadata.includeOccurrences.find(o=>o.sourceUri===uri('Empty'))!;
    const bad=f.metadata.includeOccurrences.find(o=>o.sourceUri===uri('Bad'))!;
    assert.equal(empty.expandedSpan.start,empty.expandedSpan.end);
    assert.equal(empty.source?.text,'');
    assert.deepEqual(f.problems.toArray().filter(p=>p.includeOccurrenceId).map(p=>p.includeOccurrenceId),[bad.id,bad.id]);
    assert.equal(f.metadata.includeOccurrences.length,2);
});

test('physical macro invocation ranges support include navigation and stable IDs despite expanded path growth', () => {
    const text=(path:string)=>'#define Path "'+path+'"\n#INCLUDE Path;\n';
    const f=compile(text('A'),{[uri('A')]:'! a'},{external:true});
    const occurrence=f.metadata.includeOccurrences[0]!;
    assert.equal(occurrence.sites[0]!.directiveOffset,text('A').indexOf('#INCLUDE'));
    assert.equal(occurrence.sites[0]!.directiveEndOffset,text('A').lastIndexOf(';')+1);
    assert.equal(lookupIncludeTarget(f.metadata.includeOccurrences,rootUri,rootUri,text('A').lastIndexOf('Path'))?.id,occurrence.id);
    const a=compile(text('A'),{[uri('A')]:'! much longer content'},{external:true});
    assert.equal(a.metadata.includeOccurrences[0]!.id,occurrence.id);
    assert.notDeepEqual(a.metadata.includeOccurrences[0]!.expandedSpan,occurrence.expandedSpan);
});

test('combined metadata and selected occurrence SourceValue lookups survive AnalysisResult transport', () => {
    const f=compile(header+'P: PROC;\n#INCLUDE Local;\nRETURN; END;\nQ: PROC;\n#INCLUDE Local;\nRETURN; END;\nMODEND;',{
        [uri('Local')]:'#DEFINE Value = 1;\n'
    });
    clean(f);
    const analysis=new Analysis(f.root,[],f.ast,f.problems,[],new PreprocessorConditionalBlockCollection(),f.semantic);
    const original=AnalysisResult.create(analysis,[analysis],f.metadata.includedSourceUris,
        f.metadata.includeOccurrences,f.metadata.watchedIncludeUris);
    const result=decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    assert.deepEqual(result.includedSourceUris,original.includedSourceUris);
    assert.deepEqual(result.watchedIncludeUris,original.watchedIncludeUris);
    assert.deepEqual(result.includeOccurrences.map(o=>[o.id,o.sites,o.expandedSpan]),original.includeOccurrences.map(o=>[o.id,o.sites,o.expandedSpan]));
    assert.notEqual(result.includeOccurrences[0]!.source,result.includeOccurrences[1]!.source);
    const symbols=[...result.rootAnalysis.semanticContext!.namedConstantValues.keys()].filter(s=>s.name.value==='Value');
    assert.equal(symbols.length,2);
    for(const o of result.includeOccurrences) {
        const position={uri:uri('Local'),offset:'#DEFINE '.length,occurrenceSpan:o.expandedSpan};
        const selected=symbols.filter(s=>s.name.contains(position));
        assert.equal(selected.length,1);
        assert.equal(selected[0]!.name.location!.source,o.source);
        assert.equal(findIncludeOccurrenceIdAt(result.includeOccurrences,uri('Local'),selected[0]!.name.lexicalLocation!.span),o.id);
        assert.ok(result.rootAnalysis.ast.lookupSourceValue(position));
    }
});

test('overlapping occurrences of one URI require the selected physical Source identity', () => {
    const h = 'BEGIN\n#DEFINE Value = 1;\nEND;\n#IFUDEF Pass;\n#DEFINE Pass = 1;\n#INCLUDE A;\n#FIN;\n';
    const f=compile(header+'P: PROC;\n#include "A"\nRETURN; END;\nMODEND;', {[uri('A')]:h},{external:true});
    clean(f);
    const [outer,inner]=f.metadata.includeOccurrences;
    assert.ok(outer && inner && outer.source && inner.source);
    assert.equal(outer.sourceUri,inner.sourceUri);
    assert.ok(outer.expandedSpan.start < inner.expandedSpan.start && inner.expandedSpan.end <= outer.expandedSpan.end);
    const symbols=[...f.semantic.namedConstantValues.keys()].filter(s=>s.name.value==='Value');
    assert.equal(symbols.length,2);
    const position={uri:uri('A'),offset:h.indexOf('Value'),occurrenceSpan:outer.expandedSpan};
    assert.equal(symbols.filter(s=>s.name.contains(position)).length,2);
    for (const o of [outer,inner]) {
        assert.ok(o.source);
        const selected={...position,occurrenceSpan:o.expandedSpan,occurrenceSource:o.source};
        const matches=symbols.filter(s=>s.name.contains(selected));
        assert.equal(matches.length,1);
        assert.equal(matches[0]!.name.location!.source,o.source);
        assert.equal(f.ast.lookupSourceValue(selected)?.element,matches[0]!.name);
    }
});

test('empty internal inclusion at the end of an external header remains inside its parent span', () => {
    const f=compile('#include "A"\n', {[uri('A')]:'#INCLUDE Empty;', [uri('Empty')]:''}, {external:true});
    clean(f);
    const [parent,child]=f.metadata.includeOccurrences;
    assert.ok(parent && child);
    assert.equal(parent.expandedSpan.end,child.expandedSpan.end);
    assert.equal(child.expandedSpan.start,child.expandedSpan.end);
    assert.equal(includeOccurrenceId(child.sites.slice(0,-1)),parent.id);
});


test('CompilerSource locations retain physical identity for AST folding and compiler header comments', () => {
    const f=compile(header+'#include "A"\nMODEND;',{
        [uri('A')]:'P: PROC /*+G*/;\nRETURN;\nEND;\n'
    },{external:true});
    clean(f);
    const o=f.metadata.includeOccurrences[0]!;
    assert.ok(o.source);
    const regions=new FoldingRegionCollection();
    AstFoldingCollector.collect(o.source,f.ast,regions);
    assert.ok(regions.toArray().some(r=>r.location.source===o.source));
    const controls=new CompilerControlAnalyzer().analyzeWithEntryPoints(f.ast,f.comments,f.semantic);
    assert.deepEqual(controls.diagnostics,[]);
    assert.equal(controls.gProcedures.size,1);
});

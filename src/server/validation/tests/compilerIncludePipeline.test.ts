// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import { CompilerSource } from '../../source/compilerSource';
import { ExpandedSource } from '../../source/expandedSource';
import { FileSource } from '../../source/fileSource';
import { defaultSettings, type PearlSettings } from '../../settings/pearlSettings';
import { SymbolAccessKind } from '../../semantic/symbolUsageIndex';
import type { AnalysisSourceSnapshot } from '../../utility/analysisSourceSnapshot';
import { AnalysisSnapshotCollector, type SnapshotSourceProvider } from '../../utility/analysisSnapshotCollector';
import { SnapshotIncludeSourceResolver } from '../../utility/snapshotIncludeSourceResolver';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { mayContainCompilerIncludes, preprocessCompilerInput, runCompilerFirstPass } from '../compilerFirstPass';
import { Validator } from '../validator';
import type { AnalysisResult } from '../analysisResult';

const logger = { info() {}, warn() {}, error() {} };
const main = 'file:///project/main.P';
const uri = (name: string) => new URL(name, main).href;
const snapshot = (name: string, text: string): AnalysisSourceSnapshot => ({
    uri: uri(name), text, version: 1, languageId: 'pearl'
});
function memory(text: string, includes: Record<string,string> = {}) {
    const root = snapshot('main.P', text);
    const files = new Map([root, ...Object.entries(includes).map(([name, text]) => snapshot(name,text))].map(s => [s.uri, s]));
    const calls: string[] = [];
    const provider: SnapshotSourceProvider = {
        get(uri) {
            const item = files.get(uri);
            return item ? { ...item, getText: () => item.text } : null;
        },
        resolveIncludeUri(from, path) { return new URL(path, from).href; },
        resolveInclude(from, path) {
            calls.push(`${from} -> ${path}`);
            return this.get(this.resolveIncludeUri(from, path));
        }
    };
    const collector = new AnalysisSnapshotCollector(provider, logger);
    const document = { uri: root.uri, getText: () => root.text } as Parameters<Validator['analyze']>[0];
    const analyze = (settings: PearlSettings = defaultSettings, resolver = provider as import('../../preproc/includeSourceResolver').IncludeSourceResolver) =>
        new Validator(logger).analyze(document, settings, resolver);
    return {root, files, calls, provider, collector, analyze};
}
function constant(result: AnalysisResult, name: string) {
    return [...result.rootAnalysis.semanticContext!.namedConstantValues].find(([s]) => s.name.value === name);
}
const header = 'P=MPC603; SC=2000;\nMODULE M; PROBLEM;\n';

test('productive Validator executes nested internal includes and transports the sealed common source', async () => {
    const f = memory(header + '#DEFINE Base = 3;\n#INCLUDE sub/A.INC;\nDCL Last INV FIXED INIT(B+C);\nMODEND;', {
        'sub/A.INC': '#DEFINE B = Base * 2;\n#INCLUDE ../B.INC;\n#DEFINE C = D + 1;',
        'B.INC': '#DEFINE D = B + 1;'
    });
    const result = await f.analyze();
    assert.equal(result.hasErrors(), false, [...result.problems].map(p=>p.message).join('\n'));
    assert.deepEqual(result.includedSourceUris,[uri('sub/A.INC'),uri('B.INC')]);
    assert.deepEqual(f.calls,[`${main} -> sub/A.INC`,`${uri('sub/A.INC')} -> ../B.INC`]);
    const [last, value] = constant(result,'Last')!;
    assert.equal((value as {value: bigint}).value,14n);
    const source = last.name.lexicalLocation!.source;
    assert.ok(source instanceof CompilerSource && source.isSealed);
    const decoded = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
    const [nested] = constant(decoded,'D')!;
    assert.equal(nested.name.location!.source,decoded.includeOccurrences.find(o=>o.sourceUri===uri('B.INC'))!.source);
    assert.equal(nested.name.lexicalLocation!.source,constant(decoded,'Last')![0].name.lexicalLocation!.source);
    assert.deepEqual(encodeAnalysisResult(decoded),encodeAnalysisResult(result));
});

test('snapshot discovery uses real DCL constants, nested DEFINEs and only executed include paths', async () => {
    const f = memory(header + 'DCL Debug INV FIXED INIT(0);\n#IF Debug;\n#INCLUDE DEBUG.INC;\n#ELSE;\n#INCLUDE RELEASE.INC;\n#FIN;\n#IF Choice;\n#INCLUDE YES.INC;\n#ELSE;\n#INCLUDE NO.INC;\n#FIN;\nMODEND;', {
        'RELEASE.INC': '#DEFINE Choice = 1;', 'YES.INC': '#DEFINE Answer = 42;'
    });
    const capture = f.collector.collect(f.root,defaultSettings);
    assert.deepEqual(capture.resolutions.map(r=>r.includePath),['RELEASE.INC','YES.INC']);
    assert.deepEqual(f.calls,[`${main} -> RELEASE.INC`,`${main} -> YES.INC`]);
    const live = await f.analyze();
    const replay = await f.analyze(defaultSettings,new SnapshotIncludeSourceResolver(f.root,capture));
    assert.equal(replay.hasErrors(),false,[...replay.problems].map(p=>p.message).join('\n'));
    assert.deepEqual(encodeAnalysisResult(replay),encodeAnalysisResult(live));
    assert.equal((constant(replay,'Answer')![1] as {value:bigint}).value,42n);
});

test('capture respects compiler family and sees INCLUDE generated by external expansion', async () => {
    const f = memory('#define Dir "data"\n#ifdef NEVER\n#include "dead.h"\n#endif\n#include "outer.h"\n'+header+'MODEND;', {
        'outer.h': '#IFDEF P_PPC;\n#INCLUDE Dir/PPC;\n#ELSE;\n#INCLUDE Dir/M68;\n#FIN;',
        'data/PPC': '#DEFINE Family = 1;', 'data/M68': '#DEFINE Family = 2;'
    });
    for (const [family,path,expected] of [['powerpc','data/PPC',1n],['68k','data/M68',2n]] as const) {
        const settings = {...defaultSettings, compilerFamily:family};
        const capture = f.collector.collect(f.root, settings);
        assert.deepEqual(capture.resolutions.map(r=>r.includePath),['outer.h',path]);
        const result = await f.analyze(settings,new SnapshotIncludeSourceResolver(f.root,capture));
        assert.equal((constant(result,'Family')![1] as {value:bigint}).value,expected);
        const child=result.includeOccurrences.find(o=>o.sourceUri===uri(path))!;
        assert.equal(child.sites[1]!.includingUri,uri('outer.h'));
    }
});

test('missing internal includes are captured and watched, while unrecorded active lookups fail hard', async () => {
    const f=memory(header+'#INCLUDE Missing;\n#IF 0;\n#INCLUDE Hidden;\n#FIN;\nMODEND;');
    const capture=f.collector.collect(f.root,defaultSettings);
    assert.deepEqual(capture.resolutions,[{includingUri:main,includePath:'Missing',targetUri:uri('Missing'),found:false}]);
    const result=await f.analyze(defaultSettings,new SnapshotIncludeSourceResolver(f.root,capture));
    assert.equal(result.hasErrors(),true);
    assert.deepEqual(result.includedSourceUris,[]);
    assert.deepEqual(result.watchedIncludeUris,[uri('Missing')]);
    assert.equal(result.includeOccurrences.length,0);
    await assert.rejects(f.analyze(defaultSettings,new SnapshotIncludeSourceResolver(f.root,{sources:[],resolutions:[]})),/Uncaptured include lookup/);
    f.files.set(uri('Missing'),snapshot('Missing','! new'));
    assert.deepEqual(f.collector.changedSources(f.root,capture),[uri('Missing')]);
});

test('capture detects modifications of internally included text at unchanged version and inconsistent repeated lookups', () => {
    const f=memory(header+'#INCLUDE A;\n#INCLUDE A;\nMODEND;',{'A':'! first'});
    const capture=f.collector.collect(f.root,defaultSettings);
    assert.equal(capture.sources.length,1);
    assert.equal(capture.resolutions.length,1);
    f.files.set(uri('A'),snapshot('A','! changed'));
    assert.deepEqual(f.collector.changedSources(f.root,capture),[uri('A')]);
    const resolve=f.provider.resolveInclude.bind(f.provider);
    let n=0;
    f.provider.resolveInclude=(from,path)=>{
        if (++n===2) f.files.set(uri('A'),snapshot('A','! changed again'));
        return resolve(from,path);
    };
    assert.throws(()=>f.collector.collect(f.root,defaultSettings),/Source changed during snapshot capture/);
});

test('shared pipeline preserves the fast path and detects possible directives only after external expansion', () => {
    const f=memory(header+'MODEND;');
    const first=preprocessCompilerInput(new FileSource(main,f.root.text),defaultSettings,f.provider,new ProblemCollection(),logger);
    assert.equal(mayContainCompilerIncludes(first.expanded.source),false);
    const compiled=runCompilerFirstPass(first,defaultSettings,f.provider,logger);
    assert.ok(compiled.source instanceof ExpandedSource);
    assert.equal(compiled.source,first.expanded.source);
    const text='#define Directive "#INCLUDE"\nDirective A;\n';
    const generated=preprocessCompilerInput(new FileSource(main,text),defaultSettings,f.provider,new ProblemCollection(),logger);
    assert.equal(mayContainCompilerIncludes(generated.expanded.source),true);
    const result=runCompilerFirstPass(generated,defaultSettings,f.provider,logger);
    assert.ok(result.source instanceof CompilerSource && result.source.isSealed);
    assert.deepEqual(result.metadata.watchedIncludeUris,[uri('A')]);
});

test('productive Validator shifts later external include occurrences and preserves semantic diagnostic origins', async () => {
    const f=memory(header+'#INCLUDE First;\n#include "Last"\nMODEND;',{
        'First':'#DEFINE A = 1;\n', 'Last':'DCL Invalid INV FIXED INIT(Unknown);\n'
    });
    const result=await f.analyze();
    const occurrence=result.includeOccurrences.find(o=>o.sourceUri===uri('Last'))!;
    assert.ok(occurrence);
    const error=[...result.problems].find(p=>p.message.includes('Unknown')&&p.includeOccurrenceId===occurrence.id);
    assert.ok(error,[...result.problems].map(p=>p.message).join('\n'));
    assert.equal(mapToOriginalLocation(error.location).source,occurrence.source);
    const capture=f.collector.collect(f.root,defaultSettings);
    const replay=await f.analyze(defaultSettings,new SnapshotIncludeSourceResolver(f.root,capture));
    assert.deepEqual(encodeAnalysisResult(replay),encodeAnalysisResult(result));
});

test('compiler diagnostics from repeated internal files retain their concrete include origins', async () => {
    const f=memory(header+'P: PROC;\n#INCLUDE Local;\nRETURN; END;\nQ: PROC;\n#INCLUDE Local;\nRETURN; END;\nMODEND;',{
        'Local':'DCL X INV FIXED INIT(Unknown);\n@\n'
    });
    const result=await f.analyze();
    const occurrences=result.includeOccurrences.filter(o=>o.sourceUri===uri('Local'));
    assert.equal(occurrences.length,2);
    for (const occurrence of occurrences) {
        const problems=[...result.problems].filter(p=>p.includeOccurrenceId===occurrence.id);
        assert.ok(problems.some(p=>p.message.includes('Unknown')),problems.map(p=>p.message).join('\n'));
        assert.ok(problems.length>=2);
        assert.ok(problems.every(p=>mapToOriginalLocation(p.location).source===occurrence.source));
    }
    const capture=f.collector.collect(f.root,defaultSettings);
    const replay=await f.analyze(defaultSettings,new SnapshotIncludeSourceResolver(f.root,capture));
    assert.deepEqual(encodeAnalysisResult(replay),encodeAnalysisResult(result));
});

test('compiler conditions count as constant value and existence uses, not runtime reads or blanket unused exemptions', async () => {
    const result = await memory(header + `#DEFINE Flag = 0;
#DEFINE Other = 2;
#DEFINE Unused = 1;
DCL Ready INV FIXED INIT(1);
#IF (Flag + Other) > 3;
#ELSE;
#IFDEF Ready;
#FIN;
#FIN;
#IFUDEF Flag;
#FIN;
MODEND;`).analyze();
    const a = result.rootAnalysis;
    assert.equal(result.hasErrors(), false, [...result.problems].map(p=>p.message).join('\n'));
    const usages = a.semanticContext!.symbolUsages.all;
    for (const [name, kinds] of [
        ['Flag',[SymbolAccessKind.CompilerConstantValue,SymbolAccessKind.Existence]],
        ['Other',[SymbolAccessKind.CompilerConstantValue]],
        ['Ready',[SymbolAccessKind.Existence]]
    ] as const) {
        const usage = usages.find(u=>u.declaration.value===name)!;
        assert.equal(usage.references.length,kinds.length,name);
        assert.deepEqual(usage.accesses.map(access=>access.kind),kinds,name);
        assert.equal(usage.read,false,name);
        assert.equal(usage.written,false,name);
        assert.equal(usage.unused,false,name);
        for (const ref of usage.references) {
            assert.equal(a.semanticContext!.bindings.get(ref.identifier),usage.symbol);
            assert.equal(a.symbolOccurrences.lookup(ref.identifier)?.declaration,usage.declaration);
            assert.ok(a.sourceHighlights.some(h=>h.element===ref.identifier));
        }
    }
    assert.deepEqual(usages.filter(u=>u.unused).map(u=>u.declaration.value),['Unused']);
    assert.deepEqual([...result.problems].filter(p=>p.code==='semantic.unused-symbol').map(p=>p.message),
        ["Symbol 'Unused' wird nicht verwendet."]);
});

test('skipped conditional references and negative existence tests do not bind later or nonconstant symbols', async () => {
    const result = await memory(header + `#DEFINE Skipped = 1;
DCL Variable FIXED;
#IF 0;
#IF Skipped;
#FIN;
#FIN;
#IFDEF Variable;
#FIN;
#IFUDEF Later;
#FIN;
#DEFINE Later = 1;
MODEND;`).analyze();
    assert.equal(result.hasErrors(),false,[...result.problems].map(p=>p.message).join('\n'));
    const a = result.rootAnalysis;
    const refs = a.symbolReferenceResolutions.all;
    assert.deepEqual(refs.map(r=>[r.reference.identifier.value,r.kind]),[['Variable','unresolved'],['Later','unresolved']]);
    for (const name of ['Skipped','Variable','Later']) {
        assert.equal(a.semanticContext!.symbolUsages.all.find(u=>u.declaration.value===name)?.unused,true);
    }
});

test('compiler conditional references retain exact scope identity and do not count a shadowed declaration', async () => {
    const result = await memory(header + `DCL Flag INV FIXED INIT(1);
P: PROC(Flag FIXED);
#IF Flag;
#FIN;
END;
MODEND;`).analyze();
    assert.equal(result.hasErrors(),false,[...result.problems].map(p=>p.message).join('\n'));
    const a = result.rootAnalysis;
    const flags = a.semanticContext!.symbolUsages.all.filter(u=>u.declaration.value==='Flag');
    assert.equal(flags.length,2);
    assert.deepEqual(flags.map(u=>[u.references.length,u.unused]),[[1,false],[0,true]]);
});

test('compiler conditional references from repeated includes survive semantic graph transport', async () => {
    const f = memory(header + '#DEFINE Flag = 1;\n#INCLUDE check.INC;\n#INCLUDE check.INC;\nMODEND;', {
        'check.INC': '#IF Flag;\n#FIN;\n#IFDEF Flag;\n#FIN;\n#IFUDEF Missing;\n#FIN;'
    });
    const original = await f.analyze();
    const wire = encodeAnalysisResult(original);
    const decoded = decodeAnalysisResult(structuredClone(wire));
    assert.deepEqual(encodeAnalysisResult(decoded),wire);
    assert.equal(decoded.hasErrors(),false);
    const a = decoded.rootAnalysis;
    const usage = a.semanticContext!.symbolUsages.all.find(u=>u.declaration.value==='Flag')!;
    assert.equal(usage.references.length,4);
    assert.equal(usage.read,false);
    assert.equal(usage.unused,false);
    assert.deepEqual(usage.accesses.map(access=>access.kind),[
        SymbolAccessKind.CompilerConstantValue,SymbolAccessKind.Existence,
        SymbolAccessKind.CompilerConstantValue,SymbolAccessKind.Existence
    ]);
    const references = usage.references;
    assert.equal(new Set(references.map(r=>r.identifier.location!.source)).size,2);
    assert.equal(new Set(references.map(r=>r.identifier.lexicalLocation!.span.start)).size,4);
    assert.equal(references.filter(r=>r.node===undefined).length,2);
    assert.equal(references.filter(r=>r.node!==undefined).length,2);
    assert.equal(a.symbolReferenceResolutions.all.filter(r=>r.kind==='unresolved' && r.reference.identifier.value==='Missing').length,2);
    for (const ref of references) {
        assert.equal(a.symbolReferences.lookup(ref.identifier),ref);
        assert.equal(a.symbolOccurrences.lookup(ref.identifier)?.declaration,usage.declaration);
        assert.equal(a.semanticContext!.bindings.get(ref.identifier),usage.symbol);
    }
});


test('snapshot discovery and replay agree when a switched declaration determines a later INCLUDE', async () => {
    const f=memory(header+`#DEFINE On = 1;
!:On DCL Flag INV FIXED INIT(1);
!:Missing #INCLUDE Hidden.INC;
#IFDEF Flag;
#INCLUDE Selected.INC;
#ELSE;
#INCLUDE Wrong.INC;
#FIN;
MODEND;`, {'Selected.INC':'#DEFINE Answer = 42;'});
    const capture=f.collector.collect(f.root,defaultSettings);
    assert.deepEqual(capture.resolutions.map(r=>r.includePath),['Selected.INC']);
    const live=await f.analyze();
    const replay=await f.analyze(defaultSettings,new SnapshotIncludeSourceResolver(f.root,capture));
    assert.equal(replay.hasErrors(),false,[...replay.problems].map(p=>p.message).join('\n'));
    assert.deepEqual(encodeAnalysisResult(replay),encodeAnalysisResult(live));
    assert.equal((constant(replay,'Answer')![1] as {value:bigint}).value,42n);
});

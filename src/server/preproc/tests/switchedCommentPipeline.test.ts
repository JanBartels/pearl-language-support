// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { TokenKind } from '../../lexer/token';
import { LookaheadTokenStream } from '../../parser/lookaheadTokenStream';
import { FileSource } from '../../source/fileSource';
import { defaultSettings } from '../../settings/pearlSettings';
import { preprocessCompilerInput, runCompilerFirstPass } from '../../validation/compilerFirstPass';
import { Validator } from '../../validation/validator';
import { SymbolReferenceKind } from '../../semantic/symbolReference';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import type { Logger } from '../../utility/logging/logger';

const logger: Logger = { info() {}, warn() {}, error() {} };
const header = 'P=MPC603; SC=2000; MODULE M; PROBLEM;\n';
const uri = 'file:///switched.P';
const noIncludes = {resolveInclude: () => null};

function first(text: string) {
    const source = new FileSource(uri, text);
    const problems = new ProblemCollection();
    const input = preprocessCompilerInput(source, defaultSettings, noIncludes, problems, logger);
    const pass = runCompilerFirstPass(input, defaultSettings, noIncludes, logger);
    assert.deepEqual([...problems, ...pass.lexicalProblems, ...pass.parserProblems].map(p=>p.message), []);
    assert.deepEqual(pass.state.diagnostics, []);
    return { ...pass, original: source };
}
function constants(f: ReturnType<typeof first>) {
    return new Map([...f.state.namedConstantValues].map(([s,v])=>[s.name.value,v]));
}

test('external lexer preserves switched comment as opaque text; compiler lookahead cannot lex its tail', () => {
    const text = 'A !:Flag @\r\nB';
    const source = new FileSource(uri, text);
    const externalProblems = new ProblemCollection();
    const raw = new Lexer(source, externalProblems, logger).tokenize();
    assert.equal(raw[1]?.kind,TokenKind.Comment);
    assert.equal(source.getText(raw[1]?.location.span),'!:Flag @');
    assert.equal(externalProblems.size(),0);
    for (const active of [false,true]) {
        const lexical = new ProblemCollection();
        const stream = new LookaheadTokenStream(new LexerTokenStream(source,lexical,logger));
        const prefix = stream.peek(1000);
        assert.equal(prefix.kind,TokenKind.SwitchedCommentPrefix);
        assert.equal(stream.tokenText(prefix),'!:Flag');
        assert.equal(stream.peek(10000),prefix);
        assert.equal(lexical.size(),0);
        stream.next();
        assert.equal(stream.current(),prefix);
        if (active) stream.enableSwitchedComment();
        stream.next();
        assert.equal(lexical.size(),0);
        if (active) { assert.equal(stream.tokenText(stream.current()),'@'); stream.next(); }
        assert.equal(stream.tokenText(stream.current()),'\r\n');
        assert.equal(lexical.size(),active?1:0);
        stream.next();
        assert.equal(stream.tokenText(stream.current()),'B');
    }
});

test('E06/F09 switched comments use positive signed short word rather than nonzero IF semantics', () => {
    const f = first(header + `DCL Pos INV FIXED(15) INIT(1), Neg INV FIXED(15) INIT(-1), Wide INV FIXED(31) INIT(1);
DCL C INV CHAR(1) INIT('A'), B INV BIT(1) INIT('1'B1), Variable FIXED;
#DEFINE Zero = 0;
!:Pos DCL A1 INV FIXED INIT(7);
!:Neg DCL A2 INV FIXED INIT(7);
!:Wide DCL A3 INV FIXED INIT(7);
!:C DCL A4 INV FIXED INIT(7);
!:B DCL A5 INV FIXED INIT(7);
!:Zero DCL A6 INV FIXED INIT(7);
!:Missing @ 'not lexed
!:Variable @
MODEND;`);
    assert.deepEqual(f.switchedComments.map(c=>[c.syntax.identifier.value,c.result.kind,c.result.active]),[
        ['Pos','evaluated',true],['Neg','evaluated',false],['Wide','unsupported-type',false],
        ['C','evaluated',true],['B','evaluated',false],['Zero','evaluated',false],
        ['Missing','unknown',false],['Variable','not-constant',false]
    ]);
    assert.deepEqual([...constants(f).keys()].filter(k=>/^A\d$/.test(k)),['A1','A4']);
    for (const c of f.switchedComments) {
        assert.equal(c.syntax.identifier.location!.source,f.original);
        assert.equal(f.original.getText(c.syntax.identifier.location!.span),c.syntax.identifier.value);
        assert.equal(c.syntax.payload.source,f.source);
        assert.equal(c.syntax.payload.span.start,c.syntax.prefix.lexicalLocation!.span.end);
    }
    assert.match(f.source.text,/!:Pos DCL A1/);
});

test('switch executes after preceding completed declarations and supports subsequent switches on the same line', () => {
    const f = first(header + `#DEFINE On = 1; !:On DCL Flag INV FIXED INIT(1); !:Flag DCL Second INV FIXED INIT(2);
!:Later DCL Premature INV FIXED INIT(3);
#DEFINE Later = 1;
!:Later DCL Last INV FIXED INIT(4);
MODEND;`);
    const values=constants(f);
    assert.ok(values.has('Flag') && values.has('Second') && values.has('Last'));
    assert.ok(!values.has('Premature'));
    assert.deepEqual(f.switchedComments.map(c=>c.result.active),[true,true,false,true]);
});

test('outer inactive branch does not evaluate switched comments; local scope is respected', () => {
    const f = first(header + `#DEFINE On = 1;
#IF 0;
!:On @
!:Missing #FIN;
#FIN;
P: PROC;
DCL Local INV FIXED INIT(1);
!:Local RETURN;
END;
!:Local @
MODEND;`);
    assert.deepEqual(f.switchedComments.map(c=>[c.syntax.identifier.value,c.result.active]),[['Local',true],['Local',false]]);
    assert.equal(f.switchedComments[0]?.position,'body');
    assert.equal(f.switchedComments[1]?.position,'problem');
});

test('ordinary comments and literal text are not interpreted as switched comments; disabled tail reaches EOF', () => {
    const f=first(header + `DCL S CHAR(5) INIT('!:ABC');
!+Flag @
!-Flag @
! :Flag @
!: Flag @
/* !:Flag @ */
MODEND; !:Missing @`);
    assert.equal(f.switchedComments.length,1);
    assert.equal(f.switchedComments[0]?.syntax.identifier.value,'Missing');
    assert.equal(f.switchedComments[0]?.result.active,false);
});

test('productive validator counts evaluated switches as reads, including disabled zero, and transports reference identity', async () => {
    const text=header + `#DEFINE On = 1;
#DEFINE Off = 0;
#DEFINE Unused = 1;
!:On DCL A FIXED;
!:Off @
#IF 0;
!:Unused @
#FIN;
MODEND;`;
    const original=await new Validator(logger).analyze({uri,getText:()=>text} as Parameters<Validator['analyze']>[0],defaultSettings,noIncludes);
    assert.equal(original.hasErrors(),false,[...original.problems].map(p=>p.message).join('\n'));
    const wire=encodeAnalysisResult(original);
    const decoded=decodeAnalysisResult(structuredClone(wire));
    assert.deepEqual(encodeAnalysisResult(decoded),wire);
    const a=decoded.rootAnalysis;
    for (const name of ['On','Off','Unused']) {
        const usage=a.semanticContext!.symbolUsages.all.find(u=>u.declaration.value===name)!;
        assert.equal(usage.unused,name==='Unused');
        assert.equal(usage.references.length,name==='Unused'?0:1);
        for (const reference of usage.references) {
            assert.equal(reference.kind,SymbolReferenceKind.CompilerCommentSwitch);
            assert.equal(reference.node,undefined);
            assert.equal(a.semanticContext!.bindings.get(reference.identifier),usage.symbol);
            assert.equal(a.symbolReferences.lookup(reference.identifier),reference);
            assert.equal(reference.identifier.location!.source.getText(reference.identifier.location!.span),name);
        }
    }
});

test('disabled switch does not resolve INCLUDE and repeated included switches retain their occurrences',async()=>{
    const text=header+`#DEFINE On = 1;
!:Missing #INCLUDE missing.INC;
#INCLUDE one.INC;
#INCLUDE one.INC;
MODEND;`;
    const calls:string[]=[];
    const result=await new Validator(logger).analyze({uri,getText:()=>text} as Parameters<Validator['analyze']>[0],defaultSettings,{
        resolveInclude(_from,path){calls.push(path);return path==='one.INC'?{uri:'file:///one.INC',getText:()=> '!:On ! nothing else\n'}:null;}
    });
    assert.equal(result.hasErrors(),false,[...result.problems].map(p=>p.message).join('\n'));
    assert.deepEqual(calls,['one.INC','one.INC']);
    const usage=result.rootAnalysis.semanticContext!.symbolUsages.all.find(u=>u.declaration.value==='On')!;
    assert.equal(usage.references.length,2);
    assert.equal(new Set(usage.references.map(r=>r.identifier.location!.source)).size,2);
});


test('implicit BIT and CHAR lengths, TYPE aliases and compiler family constants use the existing named-constant lookup', () => {
    const f=first(header + `TYPE Short FIXED;
DCL AliasFlag INV Short INIT(1), CharFlag INV CHAR INIT('A'), BitFlag INV BIT INIT('1'B1);
!:AliasFlag DCL FromAlias INV FIXED INIT(1);
!:CharFlag DCL FromChar INV FIXED INIT(1);
!:BitFlag DCL FromBit INV FIXED INIT(1);
!:P_PPC DCL FromFamily INV FIXED INIT(1);
MODEND;`);
    assert.deepEqual(f.switchedComments.map(c=>c.result.active),[true,true,false,true]);
    assert.deepEqual([...constants(f).keys()].filter(k=>k.startsWith('From')),['FromAlias','FromChar','FromFamily']);
});

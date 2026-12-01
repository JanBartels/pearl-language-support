// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstDumper } from '../../ast/astDumper';
import { ProblemCollection } from '../../core/problemCollection';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { TokenKind } from '../../lexer/token';
import { LookaheadTokenStream } from '../../parser/lookaheadTokenStream';
import { Parser } from '../../parser/parser';
import { FileSource } from '../../source/fileSource';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { SemanticAnalysisState } from '../../semantic/semanticAnalysisState';
import { SemanticAnalyzer } from '../../semantic/semanticAnalyzer';
import { SemanticConstantKind } from '../../semantic/semanticConstantValue';
import { collectBlockComments } from '../../validation/analysis';
import type { Logger } from '../../utility/logging/logger';
import { InternalPreprocessor } from '../internalPreprocessor';
import { Preprocessor } from '../preprocessor';
import { PreprocessorContext } from '../preprocessorContext';
import { MacroTable } from '../macroTable';
import { ConditionalStack } from '../conditionalStack';
import { PreprocessorConditionalBlockStack } from '../preprocessorConditionalBlockStack';
import { PreprocessorConditionalBlockCollection } from '../preprocessorConditionalBlockCollection';
import type { DocumentRegistry } from '../../utility/documentRegistry';

const logger: Logger = { info() {}, warn() {}, error() {} };
function compile(text: string, external = false) {
    const original = new FileSource('file:///conditionalPipeline.P', 'P=MPC603; SC=2000;\n' + text);
    const externalProblems = new ProblemCollection();
    const registry = { resolveInclude: () => null, addInclude: () => {} } as unknown as DocumentRegistry;
    const context = new PreprocessorContext(registry, new MacroTable(), new ConditionalStack(), new PreprocessorConditionalBlockStack());
    const source = external ? Preprocessor.createExpanded(new Lexer(original, externalProblems, logger).tokenize(), original,
        context, externalProblems, [], new PreprocessorConditionalBlockCollection(), logger).source : original;
    const lexical = new ProblemCollection();
    const problems = new ProblemCollection();
    const early = new EarlySemanticPass(new SemanticAnalysisState({ compilerFamily: 'powerpc' }));
    const receiver = new InternalPreprocessor(early, problems, logger);
    const stream = new LexerTokenStream(source, lexical, logger, receiver);
    const root = new Parser(stream, problems, logger, early, receiver).parse();
    receiver.finish();
    const semantic = new SemanticAnalyzer().analyzeWithState(root, early.finish(), collectBlockComments(stream.comments));
    return { source, externalProblems, lexical, problems, root, semantic, receiver, stream,
        constants: new Map([...semantic.namedConstantValues].map(([symbol,value])=>[symbol.name.value,value])) };
}
function clean(f: ReturnType<typeof compile>): void {
    assert.deepEqual([...f.lexical, ...f.problems].map(p=>p.message), []);
    assert.deepEqual(f.semantic.diagnostics, []);
}
function value(f: ReturnType<typeof compile>, name: string) {
    const constant = f.constants.get(name);
    assert.ok(constant && 'value' in constant);
    return constant.value;
}

test('compiler conditional pipeline introduces only active declarations and skips all inactive grammar and semantic events', () => {
    const f = compile(`MODULE M; PROBLEM;
#DEFINE Flag = 0;
#IF Flag;
DCL Hidden INV FIXED INIT(Unknown);
#DEFINE Ghost = Unknown;
P: PROC; BEGIN
#ELSE;
DCL Kept INV FIXED INIT(5);
#DEFINE Result = Kept + 1;
#FIN;
DCL Last INV FIXED INIT(Result);
MODEND;`);
    clean(f);
    assert.equal(value(f,'Result'),6n);
    assert.equal(value(f,'Last'),6n);
    assert.equal(f.constants.has('Ghost'),false);
    assert.equal(f.constants.has('Hidden'),false);
    assert.doesNotMatch(AstDumper.dump(f.root), /Hidden|Ghost|ProcedureDeclaration/);
    assert.equal(f.receiver.blocks.length,1);
    assert.ok(f.stream.eof());
});

test('inactive nested condition arguments are opaque and do not produce compiler lexer diagnostics', () => {
    const f = compile(`MODULE M; PROBLEM;
#IF 0;
@ 'unclosed
/* unclosed
 #IF @ Unknown 'bad
 #ELSE;
 #FIN;
 #IFDEF Bad;
 #FIN;
 #IFUDEF Other;
 #FIN;
#ELSE;
#DEFINE Good = 7;
#FIN;
MODEND;`);
    clean(f);
    assert.equal(value(f,'Good'),7n);
    assert.deepEqual(f.receiver.blocks.map(b=>b.result.kind), ['skipped','skipped','skipped','evaluated']);
    assert.ok(f.receiver.blocks[0]?.ifDirective.arguments.some(t=>t.kind===TokenKind.InactiveDirectiveText));
    assert.equal(f.stream.comments.length,0);
});

test('inactive scanning recognizes only structural directive names at line start and resumes immediately after ELSE semicolon', () => {
    const f = compile('MODULE M; PROBLEM;\r\n#IF 0; DCL Dead FIXED;\r\n! #FIN;\r\n\'literal #ELSE;\'\r\n#IFDEFextra A;\r\n#FINISH;\r\n#DEFINE Nope 0;\r\n#INCLUDE absent;\r\n\t#ELSE; DCL Live INV FIXED INIT(9);\r\n#FIN;\r\nMODEND;');
    clean(f);
    assert.equal(value(f,'Live'),9n);
    assert.equal(f.receiver.blocks.length,1);
    assert.equal(f.constants.has('Nope'),false);
    const frame = f.receiver.blocks[0]?.elseDirective;
    assert.equal(frame?.termination,'semicolon');
    assert.equal(frame?.keyword.lexicalLocation?.source,f.source);
    assert.equal(f.source.getText(frame?.keyword.lexicalLocation?.span),'#ELSE');
});

test('inactive scanning preserves lookahead barrier and never dispatches a directive', () => {
    const source = new FileSource('file:///barrier.P', '@\n#ELSE; @');
    const lexical = new ProblemCollection();
    let active = false;
    const stream = new LookaheadTokenStream(new LexerTokenStream(source, lexical, logger, {isActive:()=>active}));
    const directive = stream.peek(1000);
    assert.equal(stream.tokenText(directive),'#ELSE');
    assert.equal(stream.peek(9999),directive);
    assert.equal(lexical.size(),0);
    assert.equal(active,false);
    stream.next();
    assert.equal(stream.tokenText(stream.current()),';');
    stream.next();
    assert.equal(lexical.size(),0);
    active = true;
    stream.current();
    assert.equal(lexical.size(),1);
});

test('active comments are retained while inactive comments never enter compiler comment collection', () => {
    const f = compile(`MODULE M; PROBLEM;
/* active */
#IF 0;
/* hidden */
#ELSE /* directive comment */;
/* visible */
#FIN;
MODEND;`);
    clean(f);
    assert.deepEqual(f.stream.comments.map(t=>t.location.source.getText(t.location.span)), ['/* active */','/* visible */']);
    assert.equal(f.receiver.blocks[0]?.elseDirective?.arguments[0]?.kind,TokenKind.Comment);
});

test('conditionals can select complete modules and cross procedure scope boundaries', () => {
    const f = compile(`#IF 0;
MODULE Dead; PROBLEM; MODEND;
#ELSE
MODULE Live; PROBLEM;
P: PROC;
#IF 1;
RETURN;
END;
#ELSE;
malformed @
#FIN;
MODEND;
#FIN;`);
    clean(f);
    const dump = AstDumper.dump(f.root);
    assert.match(dump,/Live/);
    assert.doesNotMatch(dump,/Dead/);
    assert.equal(f.receiver.blocks.length,2);
    assert.equal(f.receiver.depth(),0);
});

test('failed conditions keep first branch and unfinished inactive blocks recover at actual EOF', () => {
    const f = compile(`#IF Unknown;
#DEFINE Kept = 1;
#ELSE;
#DEFINE Hidden = 2;
#FIN;
#IF 0;
#IF @
@`);
    assert.equal(value(f,'Kept'),1n);
    assert.equal(f.constants.has('Hidden'),false);
    assert.equal(f.lexical.size(),0);
    assert.equal(f.problems.size(),2);
    assert.deepEqual(f.receiver.blocks.map(b=>b.result.kind), ['error','skipped','evaluated']);
    assert.equal(f.receiver.depth(),0);
    assert.ok(f.stream.eof());
});

test('external preprocessing is complete before internal conditions select branches', () => {
    const f = compile(`#define Number "2"
#IF 0;
#define Number2 "3"
#DEFINE Hidden = Number;
#ELSE;
#DEFINE Shown = Number + Number2;
#FIN;
MODULE M; PROBLEM;
DCL Result INV FIXED INIT(Shown);
MODEND;`,true);
    clean(f);
    assert.equal(f.externalProblems.size(),0);
    assert.equal(value(f,'Result'),5n);
    assert.equal(f.constants.has('Hidden'),false);
    assert.match(f.source.text,/#DEFINE Shown = 2 \+ 3;/);
});

test('external lexer diagnostics are not retroactively removed by internal conditions', () => {
    const f = compile('#IF 0;\n@\n#FIN;\nMODULE M; PROBLEM; MODEND;',true);
    clean(f);
    assert.equal(f.externalProblems.size(),1);
    assert.equal(f.lexical.size(),0);
});

test('productive Validator selects compiler branches after external expansion', async () => {
    const { Validator } = await import('../../validation/validator');
    const { defaultSettings } = await import('../../settings/pearlSettings');
    const text = `P=MPC603; SC=2000;
#define Number "3"
#IFDEF P_PPC;
#DEFINE Choice = Number;
#ELSE;
#DEFINE Choice = 9;
#FIN;
MODULE M; PROBLEM;
DCL Result INV FIXED INIT(Choice);
MODEND;`;
    const document = { uri: 'file:///validator-conditional.P', getText: () => text } as Parameters<InstanceType<typeof Validator>['analyze']>[0];
    const validator = new Validator(logger);
    for (const [family, expected] of [['powerpc',3n],['68k',9n]] as const) {
        const result = await validator.analyze(document, { ...defaultSettings, compilerFamily: family }, {resolveInclude:()=>null});
        assert.equal(result.rootAnalysis.hasErrors(),false, [...result.problems].map(p=>p.message).join('\n'));
        const semantic = result.rootAnalysis.semanticContext!;
        const choice = [...semantic.namedConstantValues].filter(([symbol])=>symbol.name.value==='Choice');
        assert.equal(choice.length,1);
        assert.deepEqual(choice[0]?.[1], {kind: SemanticConstantKind.Fixed, value: expected});
        const resolved = [...semantic.namedConstantValues].find(([symbol])=>symbol.name.value==='Result');
        assert.deepEqual(resolved?.[1],choice[0]?.[1]);
    }
});

test('H03 through actual branch selection preserves local and later outer constant identity', () => {
    const f = compile(`MODULE M; PROBLEM;
P: PROC;
DCL PcVal INV FIXED INIT(3);
#IF PcVal == 3;
#DEFINE Local = 1;
#ELSE;
#DEFINE Local = Unknown;
#FIN;
RETURN;
END;
#IFDEF PcVal;
#DEFINE Wrong = 1;
#ELSE;
#DEFINE Gone = 1;
#FIN;
#DEFINE PcVal = 9;
#IF PcVal == 9;
#DEFINE Outer = 1;
#FIN;
MODEND;`);
    clean(f);
    assert.equal(value(f,'Local'),1n);
    assert.equal(value(f,'Gone'),1n);
    assert.equal(value(f,'Outer'),1n);
    assert.equal(f.constants.has('Wrong'),false);
    const pcValues = [...f.semantic.namedConstantValues].filter(([s])=>s.name.value==='PcVal').map(([,v])=>v);
    assert.deepEqual(pcValues,[{kind:SemanticConstantKind.Fixed,value:3n},{kind:SemanticConstantKind.Fixed,value:9n}]);
    assert.deepEqual(f.receiver.blocks.map(b=>b.result.active),[true,false,true]);
});

test('external INCLUDE still executes inside a later inactive compiler branch; internal INCLUDE does not', async () => {
    const { Validator } = await import('../../validation/validator');
    const { defaultSettings } = await import('../../settings/pearlSettings');
    const text = `P=MPC603; SC=2000;
#IF 0;
#include "defs.inc"
#INCLUDE absent.inc;
#ELSE;
#DEFINE Result = Number;
#FIN;
MODULE M; PROBLEM;
MODEND;`;
    const document = { uri: 'file:///conditional-include.P', getText: () => text } as Parameters<InstanceType<typeof Validator>['analyze']>[0];
    const calls: string[] = [];
    const result = await new Validator(logger).analyze(document, defaultSettings, {
        resolveInclude(_uri, path) {
            calls.push(path);
            return path === 'defs.inc' ? { uri: 'file:///defs.inc', getText: () => '#define Number "7"\n' } : null;
        }
    });
    assert.deepEqual(calls,['defs.inc']);
    assert.equal(result.rootAnalysis.hasErrors(),false,[...result.problems].map(p=>p.message).join('\n'));
    const constant = [...result.rootAnalysis.semanticContext!.namedConstantValues].find(([s])=>s.name.value==='Result');
    assert.deepEqual(constant?.[1],{kind:SemanticConstantKind.Fixed,value:7n});
});

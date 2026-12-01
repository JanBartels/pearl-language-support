// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { Parser } from '../../parser/parser';
import type { CompilerDirectiveSyntax } from '../../parser/parserCompilerDirectives';
import { FileSource } from '../../source/fileSource';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { SemanticAnalysisState } from '../../semantic/semanticAnalysisState';
import type { Logger } from '../../utility/logging/logger';
import { InternalPreprocessor } from '../internalPreprocessor';
import { ConditionalStack } from '../conditionalStack';

const logger: Logger = { info() {}, warn() {}, error() {} };
function fixture(text: string, finish = true) {
    const source = new FileSource('file:///conditional.P', text);
    const problems = new ProblemCollection();
    const lexical = new ProblemCollection();
    const state = new SemanticAnalysisState({ compilerFamily: 'powerpc' });
    const early = new EarlySemanticPass(state);
    const preproc = new InternalPreprocessor(early, problems, logger);
    const transitions: [string, boolean, number][] = [];
    const frames: CompilerDirectiveSyntax[] = [];
    const root = new Parser(new LexerTokenStream(source, lexical, logger), problems, logger, early, {
        processDirective(frame, position) {
            frames.push(frame);
            preproc.processDirective(frame, position);
            transitions.push([frame.keyword.value, preproc.isActive(), preproc.depth()]);
        }
    }).parse();
    if (finish) preproc.finish();
    return { source, problems, lexical, state, early, preproc, transitions, frames, root };
}
function clean(f: ReturnType<typeof fixture>): void {
    assert.deepEqual([...f.lexical, ...f.problems].map(p => p.message), []);
    assert.deepEqual(f.state.diagnostics, []);
}

test('shared conditional activity supports general conditions and unchanged external existence operations', () => {
    const stack = new ConditionalStack();
    stack.enterIf(false);
    stack.enterIfdef(true);
    assert.equal(stack.isActive(), false);
    stack.handleElse();
    assert.equal(stack.isActive(), false);
    stack.leaveConditional();
    stack.handleElse();
    assert.equal(stack.isActive(), true);
    stack.enterIfndef(true);
    assert.equal(stack.isActive(), false);
    stack.handleElse();
    assert.equal(stack.isActive(), true);
    stack.leaveConditional();
    stack.leaveConditional();
    assert.ok(stack.isEmpty());
});

test('internal conditional receiver records all transitions and original directive frames', () => {
    const f = fixture('#IF 0;\n#ELSE;\n#IFDEF P_PPC;\n#ELSE;\n#FIN;\n#FIN;');
    clean(f);
    assert.deepEqual(f.transitions, [['#IF',false,1],['#ELSE',true,1],['#IFDEF',true,2],['#ELSE',false,2],['#FIN',true,1],['#FIN',true,0]]);
    const [inner, outer] = f.preproc.blocks;
    assert.ok(inner && outer);
    assert.equal(inner.ifDirective, f.frames[2]);
    assert.equal(inner.elseDirective, f.frames[3]);
    assert.equal(inner.finDirective, f.frames[4]);
    assert.equal(outer.ifDirective, f.frames[0]);
    assert.equal(outer.elseDirective, f.frames[1]);
    assert.equal(outer.finDirective, f.frames[5]);
    assert.equal(outer.position, 'translation-unit');
    assert.equal(outer.ifDirective.keyword.location?.source, f.source);
    assert.deepEqual(inner.result, {kind:'evaluated',active:true});
    assert.deepEqual(outer.result, {kind:'evaluated',active:false});
    assert.equal(f.root.getChildren().length, 0);
});

test('inactive enclosing branches suppress nested syntax and semantic evaluation, including IFUDEF', () => {
    const f = fixture('#IF 0;\n#IF Missing;\n#ELSE;\n#FIN;\n#IFDEF;\n#FIN;\n#IFUDEF P_68K;\n#FIN;\n#ELSE;\n#IFUDEF P_68K;\n#FIN;\n#FIN;');
    clean(f);
    assert.deepEqual(f.transitions.map(t=>t[1]), [false,false,false,false,false,false,false,false,true,true,true,true]);
    for (const block of f.preproc.blocks.slice(0,3)) {
        assert.equal(block.parentActive,false);
        assert.equal(block.condition,undefined);
        assert.deepEqual(block.result,{kind:'skipped',active:false});
    }
    assert.deepEqual(f.preproc.blocks[3]?.result,{kind:'evaluated',active:true});
    assert.ok([...f.state.bindings.keys()].every(v=>v.value !== 'Missing'));
});

test('failed conditions use the first branch for recovery without pretending to evaluate successfully', () => {
    const f = fixture('#IF Unknown;\n#ELSE;\n#FIN;\n#IFDEF;\n#ELSE;\n#FIN;');
    assert.deepEqual(f.transitions.map(t=>t[1]), [true,false,true,true,false,true]);
    assert.equal(f.state.diagnostics.length,1);
    assert.equal(f.problems.size(),1);
    assert.deepEqual(f.preproc.blocks.map(b=>b.result), [{kind:'error',active:true},{kind:'error',active:true}]);
});

test('unmatched and repeated structural directives cannot corrupt the enclosing state', () => {
    const f = fixture('#ELSE;\n#FIN;\n#IF 0;\n#ELSE;\n#ELSE;\n#FIN;\n#FIN;');
    assert.deepEqual(f.transitions.map(t=>[t[1],t[2]]), [[true,0],[true,0],[false,1],[true,1],[true,1],[true,0],[true,0]]);
    assert.equal(f.problems.size(),4);
    assert.equal(f.preproc.blocks.length,1);
    assert.equal(f.preproc.blocks[0]?.elseDirective,f.frames[3]);
});

test('malformed ELSE and FIN retain deterministic structural recovery', () => {
    const f = fixture('#IF 1;\n#ELSE junk;\n#FIN junk;\n#IF 0;\n#ELSE #FIN;\n#IF 1;\n#ELSE ! comment\n#FIN;');
    assert.equal(f.problems.size(),3);
    assert.deepEqual(f.transitions.map(t=>t[1]), [true,false,true,false,true,true,true,false,true]);
    assert.equal(f.preproc.blocks.length,3);
    assert.equal(f.preproc.depth(),0);
});

test('EOF closes incomplete nested blocks without inventing FIN locations or duplicate diagnostics', () => {
    const f = fixture('#IF 0;\n#IF Unknown;\n#ELSE;',false);
    assert.equal(f.preproc.depth(),2);
    assert.equal(f.preproc.blocks.length,0);
    f.preproc.finish();
    assert.equal(f.problems.size(),2);
    assert.equal(f.preproc.depth(),0);
    assert.equal(f.preproc.isActive(),true);
    assert.deepEqual(f.preproc.blocks.map(b=>b.finDirective),[undefined,undefined]);
    assert.equal(f.preproc.blocks[0]?.elseDirective,f.frames[2]);
    f.preproc.finish();
    assert.equal(f.problems.size(),2);
});

test('conditionals can span grammar boundaries and use already introduced constants', () => {
    const f = fixture('#DEFINE A = 3;\n#IF A == 3;\nMODULE M; PROBLEM;\nDCL B INV FIXED INIT(A);\n#IF B;\n#FIN;\nMODEND;\n#FIN;');
    clean(f);
    assert.deepEqual(f.preproc.blocks.map(b=>b.result),[{kind:'evaluated',active:true},{kind:'evaluated',active:true}]);
    assert.equal(f.preproc.blocks[0]?.position,'problem');
    assert.equal(f.preproc.blocks[1]?.position,'translation-unit');
    f.early.finish();
});

test('independent compiler receivers do not share state; unsupported inactive directives are ignored', () => {
    const f = fixture('#IF 0;\n#XYZ;\n#FIN;\n#XYZ;');
    assert.equal(f.problems.size(),1);
    const other = fixture('#IFDEF P_PPC;\n#FIN;');
    clean(other);
    assert.deepEqual(other.preproc.blocks[0]?.result,{kind:'evaluated',active:true});
    assert.equal(f.preproc.blocks.length,1);
    assert.notEqual(f.preproc.blocks,other.preproc.blocks);
});

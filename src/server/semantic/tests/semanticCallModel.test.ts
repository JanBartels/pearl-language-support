// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { SourceValue } from '../../core/sourceValue';
import type { AstNode } from '../../ast/astNode';
import { ProcedureDeclarationNode } from '../../ast/problem/declarations/procedureDeclarationNode';
import { OperatorDeclarationNode } from '../../ast/problem/declarations/operatorDeclarationNode';
import { TaskDeclarationNode } from '../../ast/problem/declarations/taskDeclarationNode';
import { CallStatementNode } from '../../ast/problem/statements/callStatementNode';
import { FileSource } from '../../source/fileSource';
import { ProblemCollection } from '../../core/problemCollection';
import { defaultSettings } from '../../settings/pearlSettings';
import { preprocessCompilerInput, runCompilerFirstPass } from '../../validation/compilerFirstPass';
import { describeCallableBody, enclosingCallableBody } from '../callableBody';
import { SemanticCallModel, type SemanticCall, type SemanticCallable } from '../semanticCallModel';

const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///project/main.P';
function parse(body: string, includes: Record<string, string> = {}) {
    const source = new FileSource(uri, `P=MPC603; SC=2000; MODULE M; PROBLEM;\n${body}\nMODEND;`);
    const resolver = {
        resolveIncludeUri(from: string, path: string) { return new URL(path, from).href; },
        resolveInclude(from: string, path: string) {
            const name = new URL(path, from).href;
            const text = includes[name];
            return text === undefined ? null : { uri: name, getText: () => text };
        }
    };
    const problems = new ProblemCollection();
    const input = preprocessCompilerInput(source, defaultSettings, resolver, problems, logger);
    const first = runCompilerFirstPass(input, defaultSettings, resolver, logger);
    assert.deepEqual([...problems.toArray(), ...first.lexicalProblems.toArray(), ...first.parserProblems.toArray()]
        .map(p => p.message), []);
    return first.ast;
}
function descendants(node: AstNode): AstNode[] {
    return [node, ...node.getChildren().flatMap(descendants)];
}
function body(name: SourceValue<string>, kind: 'procedure' | 'operator' | 'task' = 'procedure'): SemanticCallable {
    return { kind, declaration: name, implementation: 'body', start: name };
}
const synthetic = (value: string) => SourceValue.synthetic(value);

test('enclosing callable is PROC, TASK or OPERATOR, not a BLOCK or REPEAT', () => {
    const ast = parse(`
        Work: PROC; END;
        Other: PROC;
            BEGIN CALL Work; END;
            REPEAT CALL Work; END;
        END;
        OPERATOR +(A FIXED, B FIXED) RETURNS(FIXED);
            CALL Work; RETURN(A+B);
        END;
        Runner: TASK; CALL Other; END;`);
    const nodes = descendants(ast);
    const calls = nodes.filter((n): n is CallStatementNode => n instanceof CallStatementNode);
    const owners = calls.map(c => enclosingCallableBody(c));
    assert.deepEqual(owners.map(n => n && describeCallableBody(n)?.declaration.value), ['Other', 'Other', '+', 'Runner']);
    assert.equal(owners[0], owners[1]);
    assert.ok(owners[2] instanceof OperatorDeclarationNode);
    assert.ok(owners[3] instanceof TaskDeclarationNode);
    const proc = owners[0] as ProcedureDeclarationNode;
    assert.equal(describeCallableBody(proc)?.end, proc.endKeyword);
    assert.equal(enclosingCallableBody(proc), undefined);
});

test('callable header is not attributed to the declared body', () => {
    const ast = parse('F: PROC(X FIXED) RETURNS(FIXED); RETURN(X); END;');
    const proc = descendants(ast).find((n): n is ProcedureDeclarationNode => n instanceof ProcedureDeclarationNode)!;
    assert.equal(enclosingCallableBody(proc.parameters[0]!), undefined);
    assert.equal(enclosingCallableBody(proc.resultType!), undefined);
    assert.equal(enclosingCallableBody(proc.body[0]!), proc);
});

test('call site inside an INCLUDE belongs to the enclosing physical caller without remapping anchors', () => {
    const ast = parse('Work: PROC; END;\nRunner: TASK;\n#include "BODY.INC"\nEND;',
        {'file:///project/BODY.INC': 'CALL Work;\n'});
    const call = descendants(ast).find((n): n is CallStatementNode => n instanceof CallStatementNode)!;
    const owner = enclosingCallableBody(call)!;
    const descriptor = describeCallableBody(owner)!;
    assert.equal(descriptor.declaration.value, 'Runner');
    assert.equal(descriptor.start.location?.source.uri, uri);
    assert.equal(call.target?.location?.source.uri, 'file:///project/BODY.INC');
});

test('expanded declaration and call site identities do not collapse at identical physical offsets', () => {
    const file = new FileSource('file:///project/repeated.INC', 'P +');
    const decl1 = new SourceValue('P', {source:file, span:{start:0,end:1}});
    const decl2 = new SourceValue('P', decl1.location);
    const site1 = new SourceValue('+', {source:file, span:{start:2,end:3}});
    const site2 = new SourceValue('+', site1.location);
    const calls: SemanticCall[] = [decl1,decl2].map((d,i) => ({
        caller:d,site:[site1,site2][i]!,form:'statement',target:{kind:'static',declaration:d},validation:'accepted'
    }));
    const model = new SemanticCallModel([body(decl1), body(decl2)], calls);
    assert.equal(model.callables.length, 2);
    assert.equal(model.calls.length, 2);
    assert.equal(model.calls[1]?.caller, decl2);
});

test('static recursion, external interface, indirect and builtin calls are distinct facts', () => {
    const p = synthetic('P'), op = synthetic('+'), task = synthetic('T'), spc = synthetic('External');
    const external: SemanticCallable = {kind:'procedure',declaration:spc,implementation:'interface',start:spc};
    const pointer = synthetic('R');
    const calls: SemanticCall[] = [
        {caller:p,site:synthetic('P'),form:'statement',target:{kind:'static',declaration:p},validation:'accepted'},
        {caller:task,site:synthetic('External'),form:'statement',target:{kind:'static',declaration:spc},validation:'notAccepted'},
        {caller:p,site:synthetic('R'),form:'function',target:{kind:'indirect',reference:pointer},validation:'accepted'},
        {caller:op,site:synthetic('SIN'),form:'function',target:{kind:'builtin',name:'SIN'},validation:'unchecked'},
        {caller:p,site:synthetic('+'),form:'operator',target:{kind:'static',declaration:op},validation:'accepted'},
        {caller:undefined,site:synthetic('Missing'),form:'statement',target:{kind:'unresolved',reason:'unknown'},validation:'notAccepted'}
    ];
    const model = new SemanticCallModel([body(p), body(op,'operator'), body(task,'task'), external], calls);
    assert.deepEqual(model.calls, calls);
    assert.equal(model.callables[3]?.implementation, 'interface');
    assert.notEqual(model.calls[0], calls[0]);
    assert.notEqual(model.calls[0]?.target, calls[0]?.target);
    calls.pop();
    assert.equal(model.calls.length, 6);
});

test('identical repeated semantic facts are deduplicated; conflicting decisions fail closed', () => {
    const p = synthetic('P'), q = synthetic('P');
    const d = body(p);
    const call: SemanticCall = {caller:p,site:synthetic('P'),form:'statement',target:{kind:'static',declaration:p},validation:'accepted'};
    const model = new SemanticCallModel([d,{...d},body(q)], [call,{...call,target:{...call.target}}]);
    assert.equal(model.callables.length, 2);
    assert.equal(model.calls.length, 1);
    assert.throws(() => new SemanticCallModel([d,body(q)], [call,{...call,target:{kind:'static',declaration:q}}]), /Conflicting semantic call/);
    assert.throws(() => new SemanticCallModel([d,body(p,'task')]), /Conflicting callable declaration/);
});

test('interfaces cannot be callers, tasks are not call targets, and unresolved calls cannot be accepted', () => {
    const p = synthetic('P'), t = synthetic('T'), i = synthetic('External');
    const declarations: SemanticCallable[] = [body(p),body(t,'task'),{kind:'procedure',implementation:'interface',declaration:i,start:i}];
    const call: SemanticCall = {caller:p,site:synthetic('P'),form:'statement',target:{kind:'static',declaration:p},validation:'accepted'};
    assert.throws(() => new SemanticCallModel(declarations,[{...call,caller:i}]), /non-body caller/);
    assert.throws(() => new SemanticCallModel(declarations,[{...call,target:{kind:'static',declaration:t}}]), /Invalid static/);
    assert.throws(() => new SemanticCallModel(declarations,[{...call,target:{kind:'static',declaration:synthetic('P')}}]), /Invalid static/);
    assert.throws(() => new SemanticCallModel(declarations,[{...call,form:'operator'}]), /Invalid static/);
    assert.throws(() => new SemanticCallModel(declarations,[{...call,form:'operator',target:{kind:'indirect'}}]), /Operator invocation/);
    assert.throws(() => new SemanticCallModel(declarations,[{...call,target:{kind:'unresolved',reason:'unknown'}}]), /cannot be accepted/);
});

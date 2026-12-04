// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstKind } from '../../ast/astKind';
import type { AstNode } from '../../ast/astNode';
import { StructTypeNode } from '../../ast/problem/types/structTypeNode';
import { OperatorDeclarationNode } from '../../ast/problem/declarations/operatorDeclarationNode';
import { ProblemCollection } from '../../core/problemCollection';
import { FileSource } from '../../source/fileSource';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { Parser } from '../../parser/parser';
import { defaultSettings } from '../../settings/pearlSettings';
import { preprocessCompilerInput, runCompilerFirstPass } from '../../validation/compilerFirstPass';
import { Validator } from '../../validation/validator';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { encodeAstGraph, decodeAstGraph } from '../../utility/transport/astGraphTransport';
import { SemanticAnalyzer } from '../semanticAnalyzer';
import { SemanticDiagnosticCode, SemanticDiagnosticSeverity } from '../semanticDiagnostic';
import { ScopeKind, createScope } from '../scope';
import { createEnvironment, type Environment } from '../environment';
import { OperatorDeclarationIndex, visibleOperatorOverloads } from '../operatorDeclarationIndex';
import { resolveSymbol } from '../symbolResolver';
import { SemanticAnalysisState } from '../semanticAnalysisState';
import { SemanticTypeKind } from '../semanticType';
import { SymbolKind } from '../symbolKind';

const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///project/main.P';
const resolver = { resolveIncludeUri(from: string, path: string) { return new URL(path, from).href; },
    resolveInclude(_from: string, _path: string) { return null; } };
const header = 'P=MPC603; SC=2000; MODULE M; PROBLEM;\n';
function descendants(node: AstNode): AstNode[] {
    return [node, ...node.getChildren().flatMap(descendants)];
}
function operators(node: AstNode): OperatorDeclarationNode[] {
    return descendants(node).filter((n): n is OperatorDeclarationNode => n.kind === AstKind.OperatorDeclaration);
}
function early(body: string) {
    const source = new FileSource(uri, header + body + '\nMODEND;');
    const problems = new ProblemCollection();
    const input = preprocessCompilerInput(source, defaultSettings, resolver, problems, logger);
    const first = runCompilerFirstPass(input, defaultSettings, resolver, logger);
    const semantic = new SemanticAnalyzer().analyzeWithState(first.ast, first.state, first.compilerBlockComments);
    return { ...first, semantic, problems, file: source };
}
function errors(r: ReturnType<typeof early>) {
    return r.semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error);
}
function syntax(r: ReturnType<typeof early>) {
    return [...r.problems.toArray(), ...r.lexicalProblems.toArray(), ...r.parserProblems.toArray()].map(p => p.message);
}

test('OPERATOR overload declarations have distinct scopes and do not enter the procedure namespace', () => {
    const r = early(`OPERATOR + (A FIXED, B FIXED) RETURNS(FIXED); RETURN(A+B); END;
        OPERATOR + (A FLOAT, B FLOAT) RETURNS(FLOAT); RETURN(A+B); END;
        Later: PROC; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    const [a,b] = operators(r.ast);
    assert.ok(a && b);
    const as = r.state.scopes.get(a)!;
    const bs = r.state.scopes.get(b)!;
    assert.equal(as.kind, ScopeKind.Operator);
    assert.equal(bs.kind, ScopeKind.Operator);
    assert.notEqual(as, bs);
    assert.equal(as.parent, bs.parent);
    assert.equal(r.state.procedureSymbols.size, 1);
    assert.equal(r.state.declarationIndex.lookupInScope(as.parent!, '+'), undefined);
    assert.notEqual(r.semantic.bindings.get(a.parameters[0]!.identifiers!.identifiers[0]!),
        r.semantic.bindings.get(b.parameters[0]!.identifiers!.identifiers[0]!));
    assert.equal(r.semantic.bindings.get(a.parameters[0]!.identifiers!.identifiers[0]!)?.kind, SymbolKind.Parameter);
});

test('named monadic operator and dyadic comparison preserve syntax and AST roundtrip', () => {
    const r = early(`OPERATOR Negate(A FIXED) RETURNS(FIXED); RETURN(-A); END;
        OPERATOR /= (A FIXED, B FIXED) RETURNS(BIT); RETURN(A /= B); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d => d.code), [SemanticDiagnosticCode.UnsupportedOperatorDeclaration]);
    assert.deepEqual([...r.state.operatorDeclarations.values()].map(e => e.name.value), ['/=']);
    const wire = encodeAstGraph(r.ast);
    const decoded = decodeAstGraph(structuredClone(wire)).root;
    assert.deepEqual(operators(decoded).map(n => n.operator?.value), ['Negate','/=']);
    assert.equal(operators(decoded)[0]!.parameters[0]!.parent, operators(decoded)[0]);
    assert.deepEqual(encodeAstGraph(decoded), wire);
});

test('OPERATOR local declarations nested bodies and labels use the ordinary semantic machinery', () => {
    const r = early(`OPERATOR + (A INV FIXED IDENT, B FIXED) RETURNS(FIXED);
        DCL Local FIXED;
        BEGIN DCL Temp FIXED; Temp=A; Local=Temp; END;
        IF B > 0 THEN GOTO Done; FIN;
        Local=Local+B;
        Done: RETURN(Local);
        END;
        Later: PROC; DCL Local FIXED; Local=1; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    const op = operators(r.ast)[0]!;
    assert.ok(descendants(op).some(n => n.kind === AstKind.Block));
    assert.ok(descendants(op).some(n => n.kind === AstKind.LabeledStatement));
    assert.ok(r.state.scopes.get(op)!.symbols.some(s => s.name.value === 'Local'));
});

test('operator result type is checked and parameters do not escape their scope', () => {
    const r = early(`OPERATOR +(A FIXED, B FIXED) RETURNS(FIXED); RETURN('abc'); END;
        Later: PROC; DCL X FIXED; X=A; END;`);
    assert.deepEqual(syntax(r), []);
    const codes = errors(r).map(d => d.code);
    assert.ok(codes.includes(SemanticDiagnosticCode.InvalidReturnType));
    assert.ok(codes.includes(SemanticDiagnosticCode.UnknownIdentifier));
});

test('early OPERATOR scopes permit local DEFINE and conditional compilation without leaking constants', () => {
    const r = early(`OPERATOR +(A FIXED, B FIXED) RETURNS(FIXED);
#DEFINE Local = 3;
#IF Local == 3;
RETURN(A+B);
#ELSE;
RETURN(Unknown);
#FIN;
END;
#IFDEF Local;
#DEFINE Leaked = 1;
#FIN;
Later: PROC; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    assert.ok([...r.semantic.namedConstantValues.keys()].some(s => s.name.value === 'Local'));
    assert.ok(![...r.semantic.namedConstantValues.keys()].some(s => s.name.value === 'Leaked'));
});

test('AST-only semantic entry point indexes OPERATOR parameters and result types', () => {
    const file = new FileSource(uri,header+'OPERATOR +(A FIXED,B FIXED) RETURNS(FIXED); RETURN(A+B); END; MODEND;');
    const problems = new ProblemCollection();
    const root = new Parser(new LexerTokenStream(file,problems,logger),problems,logger).parse();
    const result = new SemanticAnalyzer().analyze(root);
    assert.deepEqual(problems.toArray(),[]);
    assert.deepEqual(result.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error),[]);
    const op = operators(root)[0]!;
    assert.ok(result.bindings.get(op.parameters[0]!.identifiers!.identifiers[0]!));
});

test('internal include containing OPERATOR preserves later SHELLMODULE procedure and +G across transport', async () => {
    const text = `P=MPC603; SC=2000; SHELLMODULE M; Kill:'KILL'; PROBLEM;
#INCLUDE OPS.INC;
Kill: PROC /*+G*/ ((Stdin,Stdout,Stderr) DATION INOUT ALPHIC IDENT, Length FIXED, Text CHAR(255)) RETURNS(BIT(1));
RETURN('1'B); END; MODEND;`;
    const includes = { ...resolver, resolveInclude(from: string, path: string) {
        return { uri: new URL(path,from).href, getText: () => `OPERATOR +(A FIXED,B FIXED) RETURNS(FIXED);\nRETURN(A+B);\nEND;` };
    }};
    const result = await new Validator(logger).analyze({uri,getText:()=>text} as Parameters<Validator['analyze']>[0], defaultSettings, includes);
    assert.equal(result.hasErrors(),false,[...result.problems].map(p=>p.message).join('\n'));
    assert.ok(![...result.problems].some(p=>p.message.includes('unmittelbar hinter')));
    assert.equal(result.rootAnalysis.semanticContext!.shellCommandsByProcedure.size,1);
    const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
    const op = operators(restored.rootAnalysis.ast)[0]!;
    assert.equal(op.keyword.location!.source.uri,'file:///project/OPS.INC');
    assert.equal(restored.rootAnalysis.semanticContext!.shellCommandsByProcedure.size,1);
    assert.deepEqual(encodeAnalysisResult(restored),encodeAnalysisResult(result));
});

test('malformed operator header is diagnosed without losing the next procedure', () => {
    const r = early(`OPERATOR +(A FIXED, B FIXED, C FIXED) RETURNS(FIXED); RETURN(A); END;
        OPERATOR Negate(A FIXED); RETURN(A); END;
        Later: PROC; END;`);
    assert.ok(syntax(r).some(message => message.includes('one or two named')));
    assert.ok(syntax(r).some(message => message.includes('Expected RETURNS')));
    assert.equal(operators(r.ast).length,2);
    assert.equal(r.state.procedureSymbols.size,1);
    assert.equal([...r.state.procedureSymbols.values()][0]!.name.value,'Later');
});

test('operator index retains distinct overload identities, operand metadata and named types', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR *(A INV Pair IDENT, B FIXED(31)) RETURNS(Pair); RETURN(A); END;
        OPERATOR *(A INV Pair IDENT, B FIXED(15)) RETURNS(Pair); RETURN(A); END;
        OPERATOR *(A INV Pair IDENT) RETURNS(Pair); RETURN(A); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    const nodes = operators(r.ast);
    const entries = [...r.state.operatorDeclarations.values()];
    assert.equal(entries.length, 3);
    for (const [i, entry] of entries.entries()) {
        const node = nodes[i]!;
        assert.equal(entry, r.state.operatorDeclarations.get(node));
        assert.equal(entry.declaration, node);
        assert.equal(entry.name, node.operator);
        assert.equal(entry.scope, r.state.scopes.get(node)!.parent);
        assert.equal(entry.parameters[0]!.name, node.parameters[0]!.identifiers!.identifiers[0]);
        assert.equal(entry.parameters[0]!.assignmentProtected, true);
        assert.equal(entry.parameters[0]!.byIdentification, true);
        assert.equal(entry.parameters[0]!.type?.kind, SemanticTypeKind.Named);
        assert.equal(entry.resultType?.kind, SemanticTypeKind.Named);
    }
    assert.deepEqual(entries.slice(0, 2).map(e => e.parameters[1]!.type), [
        {kind: SemanticTypeKind.Fixed, precision: 31}, {kind: SemanticTypeKind.Fixed, precision: 15}
    ]);
    assert.notEqual(entries[0], entries[1]);
    assert.equal(entries[2]!.parameters.length, 1);
    assert.equal(r.state.procedureSymbols.size, 0);
});

test('operator candidates respect environment snapshots, arity, scopes and ordinary names', () => {
    const r = early(`OPERATOR *(A FIXED) RETURNS(FIXED); RETURN(A); END;
        OPERATOR *(A FIXED,B FIXED) RETURNS(FIXED); RETURN(A); END;
        OPERATOR *(A FLOAT,B FLOAT) RETURNS(FLOAT); RETURN(A); END;
        OPERATOR *(A FIXED(31),B FIXED(31)) RETURNS(FIXED(31)); RETURN(A); END;`);
    const entries = [...r.state.operatorDeclarations.values()];
    const index = new OperatorDeclarationIndex();
    const scope = createScope(ScopeKind.Module, undefined);
    const initial = createEnvironment(scope, undefined);
    const introduce = (env: Environment, i: number) => {
        const entry = entries[i]!;
        return index.introduce(env, entry.declaration, entry.parameters, entry.resultType);
    };
    const first = introduce(initial, 0);
    const second = introduce(first, 1);
    const later = introduce(second, 3);
    const child = createEnvironment(createScope(ScopeKind.Block, scope), later);
    const third = introduce(child, 2);
    const sibling = createEnvironment(createScope(ScopeKind.Block, scope), second);
    const candidates = (env: Environment, arity: 1 | 2) =>
        visibleOperatorOverloads(env, '*', arity).map(e => e.declaration);
    assert.deepEqual(candidates(initial, 1), []);
    assert.deepEqual(candidates(first, 2), []);
    assert.deepEqual(candidates(second, 1), [entries[0]!.declaration]);
    assert.deepEqual(candidates(second, 2), [entries[1]!.declaration]);
    assert.deepEqual(candidates(later, 2), [entries[1]!.declaration, entries[3]!.declaration]);
    assert.deepEqual(candidates(third, 2), [entries[2]!.declaration, entries[1]!.declaration, entries[3]!.declaration]);
    assert.deepEqual(candidates(sibling, 2), [entries[1]!.declaration]);
    assert.deepEqual(visibleOperatorOverloads(third, '-', 2), []);
    assert.equal(resolveSymbol(third, '*'), undefined);
    assert.deepEqual(scope.symbols, []);
});

test('operator index skips malformed headers and retains unresolved type information', () => {
    const r = early(`OPERATOR +(A FIXED,B FIXED,C FIXED) RETURNS(FIXED); RETURN(A); END;
        OPERATOR -(A FIXED); RETURN(A); END;
        OPERATOR *(A Missing) RETURNS(FIXED); RETURN(1); END;`);
    const nodes = operators(r.ast);
    assert.equal(r.state.operatorDeclarations.get(nodes[0]!), undefined);
    assert.equal(r.state.operatorDeclarations.get(nodes[1]!), undefined);
    const incomplete = r.state.operatorDeclarations.get(nodes[2]!);
    assert.ok(incomplete);
    assert.equal(incomplete.parameters[0]!.type, undefined);
    assert.equal([...r.state.operatorDeclarations.values()].length, 1);
});

test('AST-only completion registers the same operand signature', () => {
    const body = 'OPERATOR +(A INV FIXED IDENT,B FIXED(31)) RETURNS(FIXED); RETURN(A); END;';
    const file = new FileSource(uri, header + body + ' MODEND;');
    const problems = new ProblemCollection();
    const ast = new Parser(new LexerTokenStream(file,problems,logger),problems,logger).parse();
    const state = new SemanticAnalysisState();
    new SemanticAnalyzer().analyzeWithState(ast, state);
    const direct = [...state.operatorDeclarations.values()][0]!;
    const integrated = [...early(body).state.operatorDeclarations.values()][0]!;
    assert.ok(direct && integrated);
    const signature = (entry: typeof direct) => ({
        name: entry.name.value,
        parameters: entry.parameters.map(p => ({...p, name: p.name.value})),
        resultType: entry.resultType
    });
    assert.deepEqual(signature(direct), signature(integrated));
});

test('overload resolution separates FIXED classes and records the declared result type', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT, B FIXED(31)) RETURNS(Pair); RETURN(A); END;
        OPERATOR +(A INV Pair IDENT, B FIXED(15)) RETURNS(Pair); RETURN(A); END;
        OPERATOR -(A INV Pair IDENT,B FIXED(31)) RETURNS(Pair); RETURN(A); END;
        Use: PROC; DCL X Pair; DCL W FIXED(31); DCL N FIXED(15);
        X=X+W; X=X+N; X=X-W; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    const entries = [...r.state.operatorDeclarations.values()];
    const bindings = [...r.state.operatorBindings.values()];
    assert.deepEqual(bindings, [entries[0], entries[1], entries[2]]);
    const useExpressions = descendants(r.ast).filter(n => n.kind === AstKind.DyadicExpression || n.kind === AstKind.MonadicExpression);
    assert.equal(useExpressions.length, 3);
    assert.ok(useExpressions.every(n => r.state.expressionTypes.get(n as import('../../ast/problem/expressions/expressionNode').ExpressionNode)?.kind === SemanticTypeKind.Named));
});

test('operator chaining identifies a read-only temporary structure result, on either side', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        OPERATOR ==(A INV Pair IDENT,B INV Pair IDENT) RETURNS(BIT); RETURN(A.Value==B.Value); END;
        Use: PROC; DCL X Pair; DCL Flag BIT; Flag=(X+1)==(X+2); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    assert.deepEqual([...r.state.operatorBindings.values()].map(e=>e.name.value), ['+', '+', '==']);
});

test('temporary structure identification never makes a writable operand or an ordinary PROC actual addressable', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        OPERATOR -(A Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        Consume: PROC(A INV Pair IDENT); END;
        Use: PROC; DCL X Pair; X=(X+1)-1; CALL Consume(X+1); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidIdentificationArgument,
        SemanticDiagnosticCode.InvalidIdentificationArgument]);
    assert.deepEqual([...r.state.operatorBindings.values()].map(e=>e.name.value), ['+', '-', '+']);
});

test('a rejected writable IDENT candidate still cannot select an overload in another FIXED class', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED(31)) RETURNS(Pair); RETURN(A); END;
        OPERATOR +(A Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        Use: PROC(X INV Pair IDENT); DCL Y Pair; Y=X+1; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidIdentificationArgument]);
    assert.deepEqual([...r.state.operatorBindings.values()], [[...r.state.operatorDeclarations.values()][1]]);
});

test('a rejected exact IDENT operand cannot fall back to another FIXED class', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR +(A INV Pair IDENT,B FIXED(31)) RETURNS(Pair); RETURN(A); END;
        Use: PROC; DCL X Pair; X=X+1; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidIdentificationArgument]);
    assert.deepEqual([...r.state.operatorBindings.values()], [[...r.state.operatorDeclarations.values()][0]]);
});

test('operator VALUE class matching does not change ordinary procedure or assignment transfers', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED(7)) RETURNS(Pair); RETURN(A); END;
        Accept: PROC(B FIXED(7)); END;
        Use: PROC; DCL X Pair; DCL N FIXED(15); DCL Small FIXED(7);
        X=X+N; CALL Accept(N); Small=N; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidCallArgumentType,
        SemanticDiagnosticCode.InvalidAssignmentValueType]);
    assert.equal(r.state.operatorBindings.size, 1);
});

test('operator scalar matching uses resolved aliases and the target of one typed REF', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED]; TYPE Small FIXED(7); TYPE Large FIXED(15);
        OPERATOR +(A INV Pair IDENT,B Small) RETURNS(Pair); RETURN(A); END;
        Use: PROC; DCL X Pair; DCL N Large; DCL R REF Large INIT(N); DCL W FIXED(16);
        X=X+R; X=X+W; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidExpressionOperands]);
    assert.equal(r.state.operatorBindings.size, 1);
});

test('identical operand signatures select the first declaration, regardless of result type', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(BIT); RETURN('1'B); END;
        Use: PROC; DCL X Pair; DCL Flag BIT; X=X+1; Flag=X+1; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidAssignmentValueType]);
    const [first] = [...r.state.operatorDeclarations.values()];
    assert.deepEqual([...r.state.operatorBindings.values()], [first, first]);
});

test('standard scalar arithmetic stays intrinsic even with a visible overload', () => {
    const r = early(`OPERATOR +(A FIXED,B FIXED) RETURNS(FIXED); RETURN(A+B); END;
        Use: PROC; DCL X FIXED; X=X+1; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    assert.equal(r.state.operatorBindings.size, 0);
});

test('different nominal structure types do not match just because their layouts coincide', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED]; TYPE Other STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        Use: PROC; DCL X Other; X=X+1; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidExpressionOperands]);
    assert.equal(r.state.operatorBindings.size, 0);
});

test('operator result type is checked by the containing assignment', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        Use: PROC; DCL X Pair; DCL Y FIXED; Y=X+1; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidAssignmentValueType]);
    assert.equal(r.state.operatorBindings.size, 1);
});

test('operator result headers share REF INV validation, including aliases and dyadic forms', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        TYPE ReadOnly REF INV Pair;
        TYPE Writable REF Pair;
        DCL Obj Pair;
        OPERATOR + (A Pair, B Pair) RETURNS(REF INV Pair); RETURN(Obj); END;
        OPERATOR - (A Pair, B Pair) RETURNS(ReadOnly); RETURN(Obj); END;
        OPERATOR * (A Pair, B Pair) RETURNS(REF INV STRUCT[]); RETURN(Obj); END;
        OPERATOR / (A Pair, B Pair) RETURNS(Writable); RETURN(Obj); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(e => e.code), Array(3).fill(SemanticDiagnosticCode.InvariantReferenceResult));
    const declared = [...r.semantic.operators.declarations.values()];
    assert.equal(declared.length, 4);
    assert.deepEqual(declared.slice(0, 3).map(entry => entry.resultType), [undefined, undefined, undefined]);
    assert.equal(declared[3]!.resultType?.kind, SemanticTypeKind.Named);
});

test('a writable generic REF literal operand is not an applicable operator candidate', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B REF STRUCT[]) RETURNS(Pair); RETURN(A); END;
        OPERATOR -(A INV Pair IDENT,B REF INV STRUCT[]) RETURNS(Pair); RETURN(A); END;
        Use: PROC; DCL X Pair; X=X+'abc'; X=X-'abc'; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(e => e.code), [SemanticDiagnosticCode.InvalidExpressionOperands]);
    assert.deepEqual([...r.state.operatorBindings.values()].map(entry => entry.name.value), ['-']);
});


test('comparison aliases share lookup keys but preserve each application spelling and declaration identity', () => {
    const pairs = [['==', 'EQ'], ['/=', 'NE'], ['<', 'LT'], ['<=', 'LE'], ['>', 'GT'], ['>=', 'GE']] as const;
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        ${pairs.map(([op]) => `OPERATOR ${op}(A INV Pair IDENT,B INV Pair IDENT) RETURNS(BIT); RETURN(A.Value ${op} B.Value); END;`).join('\n')}
        Use: PROC; DCL X Pair; DCL N FIXED; DCL Flag BIT;
        ${pairs.map(([op, alias]) => `Flag=X ${op} X; Flag=X ${alias} X; Flag=N ${alias} N;`).join('\n')}
        END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    const entries = [...r.state.operatorDeclarations.values()];
    assert.deepEqual(entries.map(entry => entry.name.value), pairs.map(([op]) => op));
    assert.deepEqual([...r.state.operatorBindings].map(([site, entry]) => [site.value, entry]),
        pairs.flatMap(([op, alias], i) => [[op, entries[i]], [alias, entries[i]]]));
    assert.deepEqual(r.semantic.operators.occurrences.map(group => group.references.map(site => site.value)), pairs);
});

test('protected operator IDENT accepts parenthesized scalar operator and direct function results', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(FIXED); RETURN(B); END;
        OPERATOR -(A INV Pair IDENT,B INV FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        Make: PROC(A FIXED) RETURNS(FIXED); RETURN(A); END;
        Use: PROC; DCL X Pair;
            X=X-((X+1)); X=X-(Make(1)); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r), []);
    assert.deepEqual([...r.state.operatorBindings.values()].map(e=>e.name.value), ['+', '-', '-']);
});

test('operator temporary identification does not accept literals, intrinsic expressions or mismatched types', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR -(A INV Pair IDENT,B INV FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        Make: PROC(A FIXED) RETURNS(BIT); RETURN('1'B1); END;
        Use: PROC; DCL X Pair; DCL N FIXED;
            X=X-1; X=X-(N+1); X=X-Make(1); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidIdentificationArgument, SemanticDiagnosticCode.InvalidIdentificationArgument,
        SemanticDiagnosticCode.InvalidExpressionOperands]);
    assert.equal(r.state.operatorBindings.size, 2);
});

test('direct function results remain invalid for writable operator IDENT and ordinary IDENT calls', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        Make: PROC(A INV Pair IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR -(A Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        Consume: PROC(A INV Pair IDENT); END;
        Use: PROC; DCL X Pair; X=Make(X)-1; CALL Consume(Make(X)); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidIdentificationArgument,
        SemanticDiagnosticCode.InvalidIdentificationArgument]);
    assert.equal(r.state.operatorBindings.size, 1);
});

test('a temporary REF result is neither a reference variable nor a temporary scalar object', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        DCL N FIXED;
        Make: PROC(A FIXED) RETURNS(REF FIXED); RETURN(N); END;
        OPERATOR -(A INV Pair IDENT,B INV REF FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR +(A INV Pair IDENT,B INV FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        Use: PROC; DCL X Pair; X=X-Make(1); X=X+Make(1); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [SemanticDiagnosticCode.InvalidExpressionOperands, SemanticDiagnosticCode.InvalidIdentificationArgument]);
    assert.equal(r.state.operatorBindings.size, 1);
});


test('unsupported RTOS-UH operator declarations retain body scopes but cannot participate in overload selection', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR Combine(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        OPERATOR Negate(A INV Pair IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR -(A INV Pair IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR +(A INV Pair IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR -(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        Use: PROC; DCL X Pair; DCL N FIXED; X=-X; X=+X; X=X-N; N=-N; N=+N; END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), [
        ...Array(4).fill(SemanticDiagnosticCode.UnsupportedOperatorDeclaration),
        SemanticDiagnosticCode.InvalidExpressionOperands, SemanticDiagnosticCode.InvalidExpressionOperands]);
    assert.equal(operators(r.ast).length, 5);
    for (const op of operators(r.ast)) {
        assert.equal(r.state.scopes.get(op)?.kind, ScopeKind.Operator);
        assert.ok(r.semantic.bindings.get(op.parameters[0]!.identifiers!.identifiers[0]!));
    }
    const entries = [...r.state.operatorDeclarations.values()];
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.declaration, operators(r.ast)[4]);
    assert.deepEqual([...r.state.operatorBindings.values()], entries);
    assert.equal(r.semantic.operators.declarations.size, 1);
});


test('STRUCT alias chains match operator operands including typed REF; ordinary transfers remain structural', () => {
    const r = early(`TYPE Pair STRUCT[Value FIXED]; TYPE Alias Pair; TYPE Alias2 Alias;
        TYPE Other STRUCT[Value FIXED];
        OPERATOR +(A INV Alias2 IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        OPERATOR -(A Pair,B FIXED) RETURNS(Alias2); RETURN(A); END;
        Make: PROC(A Other) RETURNS(Pair); RETURN(A); END;
        Consume: PROC(A INV Pair IDENT); END;
        Use: PROC; DCL X Pair; DCL Y Alias2; DCL Z Other; DCL R REF Alias2 INIT(Y);
        X=Y+1; X=R+1; X=Y-1; X=R-1;
        X=Z+1; X=Z-1; X=Z; X=Make(Z); CALL Consume(Z); END;`);
    assert.deepEqual(syntax(r), []);
    assert.deepEqual(errors(r).map(d=>d.code), Array(2).fill(SemanticDiagnosticCode.InvalidExpressionOperands));
    assert.equal(r.state.operatorBindings.size, 4);
});

test('STRUCT origin survives transport and separates identical physical include executions', async () => {
    const includeUri = 'file:///project/Struct.INC';
    const text = header + `First: PROC;
#include "Struct.INC"
END;
Second: PROC;
#include "Struct.INC"
END;
MODEND;`;
    const included = 'TYPE Pair STRUCT[Value FIXED];\nDCL Obj Pair;\n';
    const result = await new Validator(logger).analyze(
        {uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings, {
            resolveIncludeUri: () => includeUri,
            resolveInclude: () => ({uri: includeUri, getText: () => included})
        });
    const wire = encodeAnalysisResult(result);
    for (const analysis of [result, decodeAnalysisResult(structuredClone(wire))]) {
        const c = analysis.rootAnalysis.semanticContext!;
        const structures = [...c.typeDefinitions.values()].filter(t=>t.kind === SemanticTypeKind.Struct);
        assert.equal(structures.length, 2);
        const origins = structures.map(t=>t.origin);
        assert.ok(origins[0] && origins[1]);
        assert.notEqual(origins[0], origins[1]);
        const nodes = descendants(analysis.rootAnalysis.ast).filter((n): n is StructTypeNode => n instanceof StructTypeNode);
        assert.equal(nodes.length, 2);
        assert.deepEqual(new Set(origins), new Set(nodes.map(n=>n.keyword)));
        for (const node of nodes) assert.ok(origins.includes(node.keyword));
        assert.equal(origins[0].value, origins[1].value);
    }
});

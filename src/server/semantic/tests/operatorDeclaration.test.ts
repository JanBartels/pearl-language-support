// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstKind } from '../../ast/astKind';
import type { AstNode } from '../../ast/astNode';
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
import { ScopeKind } from '../scope';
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
    assert.deepEqual(errors(r), []);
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

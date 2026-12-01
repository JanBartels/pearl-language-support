// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstNode } from '../../ast/astNode';
import { AstKind } from '../../ast/astKind';
import { AstDumper } from '../../ast/astDumper';
import { ModuleNode } from '../../ast/module/moduleNode';
import { DefineDeclarationNode } from '../../ast/preproc/defineDeclarationNode';
import { ProblemCollection } from '../../core/problemCollection';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { SemanticAnalyzer } from '../../semantic/semanticAnalyzer';
import { FileSource } from '../../source/fileSource';
import { encodeAstGraph, decodeAstGraph } from '../../utility/transport/astGraphTransport';
import type { Logger } from '../../utility/logging/logger';
import { Parser } from '../parser';
import type { ParserCompilerDirectives } from '../parserCompilerDirectives';

const logger: Logger = { info() {}, warn() {}, error() {} };
function fixture(text: string) {
    const source = new FileSource('file:///define.P', text);
    const lexical = new ProblemCollection();
    const problems = new ProblemCollection();
    const stream = new LexerTokenStream(source, lexical, logger);
    const pass = new EarlySemanticPass();
    const parse = (receiver?: ParserCompilerDirectives) => new Parser(stream, problems, logger, pass, receiver).parse();
    return { source, lexical, problems, stream, pass, parse };
}
function definitions(node: AstNode): DefineDeclarationNode[] {
    return [...(node instanceof DefineDeclarationNode ? [node] : []), ...node.getChildren().flatMap(definitions)];
}
function assertClean(f: ReturnType<typeof fixture>): void {
    assert.deepEqual([...f.lexical, ...f.problems].map(p => p.message), []);
}

test('DEFINE accepts the documented form and the optional separators of the HTTP server', () => {
    const f = fixture('#DEFINE Limit = 20971520(31);\r\n#DEFINE WsLenLimitShort 125\r\n#DEFINE Last -3');
    const nodes = definitions(f.parse());
    assertClean(f);
    assert.deepEqual(nodes.map(d => [d.name.value, d.equals?.value, d.semicolon?.value]), [
        ['Limit', '=', ';'], ['WsLenLimitShort', undefined, undefined], ['Last', undefined, undefined]
    ]);
    const first = nodes[0]!.expression.left.firstTerm.firstFactor.operand;
    assert.equal(first.kind, 'integer');
    if (first.kind === 'integer') assert.equal(first.precision?.value, '31');
    assert.equal(nodes[2]!.expression.left.firstTerm.firstFactor.sign?.value, '-');
});

test('compiler expressions reuse arithmetic precedence and allow just one outer comparison', () => {
    const f = fixture('#DEFINE X = (A + 2)*3 - 4 > B + 5;\n#DEFINE Y = A == B;\n#DEFINE Z = A \\= B;');
    const nodes = definitions(f.parse());
    assertClean(f);
    assert.deepEqual(nodes.map(d => d.expression.operator?.value), ['>', '==', '\\=']);
    const x = nodes[0]!.expression;
    assert.equal(x.left.firstTerm.firstFactor.operand.kind, 'parenthesized');
    assert.equal(x.left.firstTerm.tails[0]?.operator.value, '*');
    assert.equal(x.left.tails[0]?.operator.value, '-');
    assert.equal(x.right?.tails[0]?.operator.value, '+');
    assert.equal(x.operator?.lexicalLocation?.source, f.source);
});

test('invalid DEFINE arguments are diagnosed without consuming following declarations', () => {
    for (const invalid of ['#DEFINE;', '#DEFINE DCL = 1;', '#DEFINE X =;', '#DEFINE X 1 +;',
        '#DEFINE X = 1 / 2;', '#DEFINE X = 1 // 2;', '#DEFINE X = 1 REM 2;',
        '#DEFINE X = TOFIXED \'A\';', '#DEFINE X = 1 FIT 15;', '#DEFINE X = (1 > 0);',
        '#DEFINE X = 1 > 0 == 1;', '#DEFINE X = 1 >= 0;', '#DEFINE X = 1 2;',
        '#DEFINE X = 1 #DEFINE Y = 2;']) {
        const f = fixture(`${invalid}\n#DEFINE Good = 7;\nMODULE M; PROBLEM; DCL A FIXED; MODEND;`);
        const root = f.parse();
        assert.ok(!f.problems.isEmpty(), invalid);
        assert.deepEqual(definitions(root).map(d => d.name.value), invalid.includes('#DEFINE Y') ? ['Y', 'Good'] : ['Good'], invalid);
        assert.equal(root.getChildren().at(-1)?.kind, AstKind.Module, invalid);
        assert.ok(f.stream.eof(), invalid);
    }
});

test('DEFINE retains source order before MODULE, in module header, SYSTEM, PROBLEM and bodies', () => {
    const f = fixture(`
#DEFINE Before = 1;
SHELLMODULE M;
P: 'p';
#DEFINE Header = 2;
Q: 'q';
SYSTEM;
#DEFINE Sys = 3;
PROBLEM;
DCL Local FIXED;
#DEFINE Global = 4;
P: PROC;
#DEFINE ProcVal = 5;
BEGIN
#DEFINE Nested = 6;
END;
RETURN;
#DEFINE AfterStatement = 7;
END;
Q: PROC;
IF 1 == 1 THEN
#DEFINE Branch = 8;
RETURN;
FIN;
END;
#DEFINE AfterProc = 9;
MODEND;
`);
    const root = f.parse();
    assertClean(f);
    const nodes = definitions(root);
    assert.deepEqual(nodes.map(d => d.name.value), ['Before','Header','Sys','Global','ProcVal','Nested','AfterStatement','Branch','AfterProc']);
    const module = root.getChildren()[1] as ModuleNode;
    assert.deepEqual(module.headerChildren.map(d => d.kind), [AstKind.ShellCommand, AstKind.DefineDeclaration, AstKind.ShellCommand]);
    assert.deepEqual(module.shellCommands.map(d => d.procedureName.value), ['P','Q']);
    assert.equal(nodes[0]!.parent, root);
    assert.equal(nodes[1]!.parent, module);
    assert.equal(nodes[2]!.parent?.kind, AstKind.SystemPart);
    assert.equal(nodes[3]!.parent?.kind, AstKind.ProblemPart);
    assert.equal(nodes[4]!.parent?.kind, AstKind.ProcedureDeclaration);
    assert.equal(nodes[5]!.parent?.kind, AstKind.Block);
    assert.ok(nodes.every(n => n.expression.parent === n));
});

test('DEFINE receiver gets the identical AST node before any following lexer work', () => {
    const f = fixture('MODULE M; PROBLEM; DCL A INV FIXED INIT(3); #DEFINE X = A+1; @ MODEND;');
    let received: DefineDeclarationNode | undefined;
    const root = f.parse({ processDirective(syntax, position, definition) {
        assert.equal(syntax.keyword.value, '#DEFINE');
        assert.equal(position, 'problem');
        assert.equal(f.pass.lookupConstant('A').kind, 'constant');
        assert.ok(f.lexical.isEmpty());
        assert.equal(definition?.parent?.kind, AstKind.ProblemPart);
        received = definition;
    }});
    assert.ok(received);
    assert.equal(definitions(root)[0], received);
    assert.equal(f.lexical.size(), 1);
});

test('DEFINE AST transport retains ordered children, source lookup, documentation and parent links', () => {
    const f = fixture('#DEFINE Outer = 2; SHELLMODULE M; P: \'p\'; #DEFINE Inner = Outer > 1; Q: \'q\'; PROBLEM; MODEND;');
    const root = f.parse();
    assertClean(f);
    const wire = encodeAstGraph(root, [f.source]);
    assert.throws(() => decodeAstGraph({ ...wire, version: 1 } as unknown as typeof wire), /version/);
    const copy = decodeAstGraph(structuredClone(wire)).root;
    assert.equal(AstDumper.dump(copy), AstDumper.dump(root));
    const d = definitions(copy)[1]!;
    assert.ok(d instanceof DefineDeclarationNode);
    assert.equal(d.parent?.kind, AstKind.Module);
    assert.equal(d.expression.parent, d);
    assert.equal(d.expression.left.parent, d.expression);
    const lookup = copy.lookupSourceValue({ uri: f.source.uri, offset: f.source.text.indexOf('Inner') + 1 });
    assert.equal(lookup?.element, d.name);
    if (!lookup) throw new Error('Missing DEFINE name');
    assert.match(d.documentationProvider().getDocumentation(d, lookup)!, /Inner/);
    assert.deepEqual((d.parent as ModuleNode).shellCommands.map(c => c.procedureName.value), ['P', 'Q']);
});

test('DEFINE introduces symbols through semantic events and replays them during completion', () => {
    const f = fixture('#DEFINE Before = 5; MODULE M; PROBLEM; #DEFINE InModule = 6; MODEND;');
    const root = f.parse();
    assertClean(f);
    assert.equal(f.pass.lookupConstant('Before').kind, 'constant');
    const state = f.pass.finish();
    const semantic = new SemanticAnalyzer().analyzeWithState(root, state);
    for (const definition of definitions(root)) {
        assert.equal(semantic.bindings.get(definition.name), state.bindings.get(definition.name));
        assert.ok(semantic.bindings.has(definition.name));
    }
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstDumper } from '../../ast/astDumper';
import { AstKind } from '../../ast/astKind';
import type { AstNode } from '../../ast/astNode';
import type { ModuleNode } from '../../ast/module/moduleNode';
import type { DclDeclarationNode } from '../../ast/problem/declarations/dclDeclarationNode';
import type { ProcedureDeclarationNode } from '../../ast/problem/declarations/procedureDeclarationNode';
import type { RepetitionNode } from '../../ast/problem/statements/repetitionNode';
import { ProblemCollection } from '../../core/problemCollection';
import { ArrayTokenStream } from '../../lexer/arrayTokenStream';
import { Lexer } from '../../lexer/lexer';
import { TokenKind } from '../../lexer/token';
import { LookaheadTokenStream } from '../../parser/lookaheadTokenStream';
import { Parser } from '../../parser/parser';
import { FileSource } from '../../source/fileSource';
import type { Logger } from '../../utility/logging/logger';
import { EarlySemanticPass } from '../earlySemanticPass';
import { ScopeKind } from '../scope';
import { SemanticAnalysisState } from '../semanticAnalysisState';
import { SemanticAnalyzer } from '../semanticAnalyzer';
import { SemanticConstantKind } from '../semanticConstantValue';
import { SemanticDiagnosticCode } from '../semanticDiagnostic';
import { SymbolKind } from '../symbolKind';
import { resolveSymbol } from '../symbolResolver';

const logger: Logger = { info() {}, warn() {}, error() {} };

/** Observes real committed parser events, without traversing the completed AST. */
class ObservingPass extends EarlySemanticPass {
    onNode?: (node: AstNode) => void;
    onLeave?: (node: AstNode) => void;
    override processNode(node: AstNode) {
        const decisions = super.processNode(node);
        this.onNode?.(node);
        return decisions;
    }
    override leaveScope(node: AstNode): void {
        this.onLeave?.(node);
        super.leaveScope(node);
    }
}

function fixture(text: string, pass = new ObservingPass(), prefetch = false) {
    const source = new FileSource('file:///parser-early.P', text);
    const problems = new ProblemCollection();
    const tokens = new Lexer(source, problems, logger).tokenize();
    const stream = new LookaheadTokenStream(new ArrayTokenStream(tokens, source));
    if (prefetch) {
        // Even fetching every raw token must not invoke a semantic operation.
        assert.equal(stream.peek(tokens.length).kind, TokenKind.EOF);
        assert.equal(pass.environment.scope, pass.state.translationUnitScope);
        assert.equal(pass.state.indexedNodes.size, 0);
        assert.equal(pass.state.namedConstantValues.size, 0);
    }
    const root = new Parser(stream, problems, logger, pass).parse();
    const modules = root.getChildren().filter(n => n.kind === AstKind.Module) as ModuleNode[];
    assert.equal(pass.environment.scope, pass.state.translationUnitScope);
    return { root, modules, pass, problems, source, tokens,
        complete: () => new SemanticAnalyzer().analyzeWithState(root, pass.finish()) };
}

function fixed(pass: EarlySemanticPass, name: string, expected: bigint) {
    const lookup = pass.lookupConstant(name);
    assert.ok(lookup.kind === 'constant', name);
    assert.deepEqual(lookup.value, { kind: SemanticConstantKind.Fixed, value: expected });
    return lookup.symbol;
}

const prefix = 'P=MPC603; SC=2000; MODULE M; PROBLEM; ';

test('parser commits DCL and TYPE in source order even when raw lookahead reaches EOF', () => {
    const pass = new ObservingPass();
    const observed: AstNode[] = [];
    pass.onNode = node => {
        observed.push(node);
        if (node.kind === AstKind.DclDeclaration) {
            if (observed.length === 3) {
                fixed(pass, 'A', 3n);
                assert.equal(pass.lookupConstant('B').kind, 'unknown');
                assert.equal(pass.lookupConstant('Var').kind, 'not-constant');
            } else {
                fixed(pass, 'B', 4n);
            }
        }
    };
    const f = fixture(prefix + `TYPE Base FIXED(15); TYPE Alias Base;
        DCL A INV Alias INIT(3), Var FIXED; DCL B INV FIXED INIT(A + 1); MODEND;`, pass, true);
    assert.deepEqual(f.problems.toArray(), []);
    const declarations = f.modules[0]!.problemPart!.getChildren();
    assert.deepEqual(observed, declarations);
    const early = [...pass.state.namedConstantValues];
    assert.equal(early.length, 2);
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    for (const [symbol, value] of early) assert.equal(result.namedConstantValues.get(symbol), value);
    const plainProblems = new ProblemCollection();
    const plain = new Parser(new ArrayTokenStream(f.tokens, f.source), plainProblems, logger).parse();
    assert.equal(AstDumper.dump(f.root), AstDumper.dump(plain));
    assert.deepEqual(plainProblems.toArray(), []);
});

test('real PROC, TASK, block and repetition parsers pair scope events and retain header identity', () => {
    const pass = new ObservingPass();
    const kinds: ScopeKind[] = [];
    pass.onNode = node => {
        if (node.kind !== AstKind.DclDeclaration) return;
        const name = (node as DclDeclarationNode).declarations[0]!.identifiers.identifiers[0]!.value;
        kinds.push(pass.environment!.scope.kind);
        if (name === 'Local') {
            assert.equal(resolveSymbol(pass.environment, 'A')?.kind, SymbolKind.Parameter);
            fixed(pass, 'A', 3n);
            fixed(pass, 'Local', 3n);
        }
        if (name === 'LoopLocal') {
            assert.equal(resolveSymbol(pass.environment, 'I')?.kind, SymbolKind.LoopControlVariable);
            fixed(pass, 'LoopLocal', 4n);
        }
        if (name === 'TaskLocal') assert.equal(pass.lookupConstant('Local').kind, 'unknown');
    };
    const f = fixture(prefix + `DCL A INV FIXED INIT(3);
        Run: PROC(A FIXED); DCL Local INV FIXED INIT(A);
            BEGIN DCL Inner INV FIXED INIT(Local); END;
            FOR I FROM 1 TO 2 REPEAT DCL LoopLocal INV FIXED INIT(Local + 1); END;
        END;
        Worker: TASK MAIN; DCL TaskLocal INV FIXED INIT(A); END;
        MODEND;`, pass);
    assert.deepEqual(f.problems.toArray(), []);
    assert.deepEqual(kinds, [ScopeKind.Module, ScopeKind.Procedure, ScopeKind.Block, ScopeKind.Repetition, ScopeKind.Task]);
    const proc = f.modules[0]!.problemPart!.getChildren()[1] as ProcedureDeclarationNode;
    const loop = proc.body[2] as RepetitionNode;
    const procScope = pass.state.scopes.get(proc);
    assert.equal(pass.state.scopes.get(loop)?.parent, procScope);
    assert.ok(pass.state.loopControlSymbols.has(loop));
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    assert.equal(pass.state.scopes.get(proc), procScope);
    assert.equal(result.namedConstantValues.size, 5);
});

test('labels are reserved before a nested statement, without scope changes in IF branches', () => {
    const pass = new ObservingPass();
    pass.onNode = node => {
        if (node.kind !== AstKind.DclDeclaration || pass.environment?.scope.kind !== ScopeKind.Block) return;
        const scope = pass.environment.scope;
        assert.ok(scope.parent);
        assert.ok(pass.state.declarationIndex.lookupReservedName(scope.parent, 'Mark'));
        assert.ok(pass.state.declarationIndex.lookupReservedName(scope.parent, 'Also'));
        assert.equal(pass.lookupConstant('Mark').kind, 'not-constant');
    };
    const f = fixture(prefix + `Run: PROC;
        IF 1 == 1 THEN
            Mark: Also: BEGIN DCL Local INV FIXED INIT(4); END;
        ELSE ; FIN; GOTO Mark;
        END; MODEND;`, pass);
    assert.deepEqual(f.problems.toArray(), []);
    const result = f.complete();
    assert.deepEqual(result.diagnostics, []);
    assert.ok([...result.bindings.values()].some(s => s.kind === SymbolKind.Label && s.name.value === 'Mark'));
});

test('discarded direct IF declarations are never sent to the early pass', () => {
    const pass = new ObservingPass();
    const seen: string[] = [];
    pass.onNode = node => {
        if (node.kind === AstKind.DclDeclaration) {
            seen.push(...(node as DclDeclarationNode).declarations.flatMap(s => s.identifiers.identifiers.map(n => n.value)));
        }
    };
    const f = fixture(prefix + `Run: PROC;
        IF 1 == 1 THEN DCL Invalid INV FIXED INIT(7);
            BEGIN DCL Valid INV FIXED INIT(8); END;
        FIN; END; MODEND;`, pass);
    assert.ok(f.problems.toArray().some(p => p.message.includes('Declarations inside IF/CASE')));
    assert.deepEqual(seen, ['Valid']);
    assert.deepEqual([...f.complete().namedConstantValues.keys()].map(s => s.name.value), ['Valid']);
});

test('recovery closes all open scopes even when END and MODEND are absent', () => {
    const pass = new ObservingPass();
    const closed: AstKind[] = [];
    pass.onLeave = node => closed.push(node.kind);
    const f = fixture(prefix + `Run: PROC; BEGIN REPEAT DCL Local INV FIXED INIT(7);`, pass);
    assert.ok(f.problems.size() > 0);
    assert.deepEqual(closed, [AstKind.Repetition, AstKind.Block, AstKind.ProcedureDeclaration, AstKind.Module]);
    assert.equal(f.complete().namedConstantValues.size, 1);
});

test('module settings are passed with exact AST identity and do not leak across recovered modules', () => {
    const pass = new ObservingPass();
    const configs: unknown[] = [];
    pass.onNode = node => {
        if (node.kind === AstKind.DclDeclaration) {
            configs.push(pass.state.moduleConfigurationsByScope.get(pass.environment!.scope));
        }
    };
    const f = fixture(`P=MPC603; SC=2000; MODE=CLOCK50;
        MODULE M; PROBLEM; DCL A INV DURATION INIT(0.00005 SEC); MODEND;
        P=68000; SC=2000; MODULE N; PROBLEM; DCL B INV FIXED INIT(3); MODEND;`, pass);
    assert.deepEqual(f.problems.toArray(), []);
    assert.equal(f.modules.length, 2);
    const result = f.complete();
    assert.equal(pass.state.moduleConfigurations.get(f.modules[0]!), configs[0]);
    assert.equal(pass.state.moduleConfigurations.get(f.modules[1]!), configs[1]);
    assert.notDeepEqual(configs[0], configs[1]);
    assert.equal(result.namedConstantValues.size, 2);
    assert.equal(result.diagnostics.length, 1); // second MODULE is rejected, but still analyzed
});

test('the same diagnostic content survives early analysis, independent of phase order', () => {
    const f = fixture(prefix + `Run: PROC(Val FIXED); DCL Copy INV FIXED INIT(Val); END;
        DCL Val INV FIXED INIT(3); MODEND;`);
    const before = new SemanticAnalyzer().analyze(f.root);
    const after = f.complete();
    const key = (d: (typeof after.diagnostics)[number]) => [d.code, d.severity, d.location.span.start, d.location.span.end, d.message].join('|');
    assert.deepEqual(after.diagnostics.map(key).sort(), before.diagnostics.map(key).sort());
    assert.ok(after.diagnostics.some(d => d.code === SemanticDiagnosticCode.ExpectedNamedFixedConstant));
    assert.deepEqual([...after.namedConstantValues.keys()].map(s => s.name.value), ['Val']);
});

test('early pipeline reports truncation and preserves ordinary runtime parameter resolution', () => {
    const pass = new ObservingPass(new SemanticAnalysisState());
    const f = fixture(prefix + `DCL Index INV FIXED INIT(100), Values(10) FIXED;
        Run: PROC(Index FIXED); DCL C CHAR(1), Text CHAR(3); C = Text; Values(Index) = 1; END;
        MODEND;`, pass);
    assert.deepEqual(f.problems.toArray(), []);
    assert.deepEqual(f.complete().diagnostics.map(d => d.code), [SemanticDiagnosticCode.PossibleCharacterTruncation]);
});

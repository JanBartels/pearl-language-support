// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { AstNode } from '../../../../ast/astNode';
import { BlockNode } from '../../../../ast/problem/statements/blockNode';
import { RepetitionNode } from '../../../../ast/problem/statements/repetitionNode';
import { ProcedureDeclarationNode } from '../../../../ast/problem/declarations/procedureDeclarationNode';
import { IfStatementNode } from '../../../../ast/problem/statements/ifStatementNode';
import { CaseStatementNode } from '../../../../ast/problem/statements/caseStatementNode';
import { LabeledStatementNode } from '../../../../ast/problem/statements/labeledStatementNode';
import { ProblemCollection } from '../../../../core/problemCollection';
import { Lexer } from '../../../../lexer/lexer';
import { Parser } from '../../../parser';
import { ConditionalStack } from '../../../../preproc/conditionalStack';
import { MacroTable } from '../../../../preproc/macroTable';
import { Preprocessor } from '../../../../preproc/preprocessor';
import { PreprocessorContext } from '../../../../preproc/preprocessorContext';
import { PreprocessorConditionalBlockCollection } from '../../../../preproc/preprocessorConditionalBlockCollection';
import { PreprocessorConditionalBlockStack } from '../../../../preproc/preprocessorConditionalBlockStack';
import { SemanticAnalyzer } from '../../../../semantic/semanticAnalyzer';
import { SemanticDiagnosticSeverity } from '../../../../semantic/semanticDiagnostic';
import { SymbolReferenceCollector } from '../../../../semantic/symbolReferenceCollector';
import { SymbolReferenceResolver } from '../../../../semantic/symbolReferenceResolver';
import { SymbolReferenceKind } from '../../../../semantic/symbolReference';
import { SymbolKind } from '../../../../semantic/symbolKind';
import { FileSource } from '../../../../source/fileSource';
import type { DocumentRegistry } from '../../../../utility/documentRegistry';
import type { Logger } from '../../../../utility/logging/logger';

const logger: Logger = { info() {}, warn() {}, error() {} };

function analyze(body: string) {
    const source = new FileSource('file:///case-boundary-label.P',
        `P=MPC603; SC=2000; MODULE CaseLabel; PROBLEM;
        Run: PROC;
            DCL FixedVar FIXED;
            ${body}
        END;
        MODEND;`);
    const problems = new ProblemCollection();
    const tokens = new Lexer(source, problems, logger).tokenize();
    const context = new PreprocessorContext(
        {} as DocumentRegistry, new MacroTable(), new ConditionalStack(),
        new PreprocessorConditionalBlockStack()
    );
    const stream = Preprocessor.create(tokens, source, context, problems, [],
        new PreprocessorConditionalBlockCollection(), logger);
    const ast = new Parser(stream, problems, logger).parse();
    const semantic = new SemanticAnalyzer().analyze(ast);
    const references = new SymbolReferenceCollector().collect(ast);
    const resolutions = new SymbolReferenceResolver().resolve(references, semantic);
    const cases: CaseStatementNode[] = [];
    const visit = (node: AstNode): void => {
        if (node instanceof CaseStatementNode) cases.push(node);
        node.getChildren().forEach(visit);
    };
    visit(ast);
    return { source, ast, problems: problems.toArray().map(p => p.message),
        semantic, resolutions, cases };
}

test('label immediately before the next ALT remains valid and does not consume ALT', () => {
    const r = analyze(`CASE FixedVar
        ALT
            RETURN;
        GotoMarke:
        ALT
            RETURN;
        FIN;`);
    assert.deepEqual(r.problems, []);
    assert.equal(r.cases.length, 1);
    assert.equal(r.cases[0].alternatives.length, 2);
    const first = r.cases[0].alternatives[0];
    const last = first.body[first.body.length - 1];
    assert.ok(last instanceof LabeledStatementNode);
    assert.equal(last.statement, undefined);
    assert.deepEqual(last.labels.map(l => l.value), ['GotoMarke']);
    const offset = r.source.text.indexOf('GotoMarke:');
    const lookup = r.ast.lookupSourceValue({ uri: r.source.uri, offset });
    assert.equal(lookup?.element, last.labels[0]);
    assert.equal(lookup?.node, last);
    assert.equal(r.semantic.bindings.get(last.labels[0])?.kind, SymbolKind.Label);
    assert.deepEqual(r.semantic.diagnostics
        .filter(d => d.severity === SemanticDiagnosticSeverity.Error)
        .map(d => d.message), []);
});

test('a GOTO resolves to a label just before the following ALT', () => {
    const r = analyze(`CASE FixedVar
        ALT
            GOTO GotoMarke;
        GotoMarke:
        ALT
            RETURN;
        FIN;`);
    assert.deepEqual(r.problems, []);
    const jump = r.resolutions.all.find(reference =>
        reference.reference.kind === SymbolReferenceKind.JumpTarget
        && reference.reference.identifier.value === 'GotoMarke');
    assert.equal(jump?.kind, 'bound');
    if (jump?.kind === 'bound') {
        assert.equal(jump.symbol.kind, SymbolKind.Label);
        assert.equal(jump.declaration.value, 'GotoMarke');
        assert.equal(r.resolutions.referencesOf(jump.declaration).length, 1);
    }
});

test('a label before OUT preserves the OUT branch', () => {
    const r = analyze(`CASE FixedVar ALT RETURN; Ende: OUT RETURN; FIN;`);
    assert.deepEqual(r.problems, []);
    assert.equal(r.cases[0].alternatives.length, 1);
    assert.ok(r.cases[0].outClause);
    const last = r.cases[0].alternatives[0].body.at(-1);
    assert.ok(last instanceof LabeledStatementNode);
    assert.equal(last.statement, undefined);
});


function descendants(node: AstNode): AstNode[] {
    return [node, ...node.getChildren().flatMap(descendants)];
}

function checkEndLabel(r: ReturnType<typeof analyze>,
    owner: BlockNode | RepetitionNode | ProcedureDeclarationNode,
    names: readonly string[]): void {
    assert.equal(owner.endKeyword?.value, 'END');
    const last = owner.body.at(-1);
    assert.ok(last instanceof LabeledStatementNode);
    assert.equal(last.statement, undefined);
    assert.equal(last.parent, owner);
    assert.deepEqual(last.labels.map(l => l.value), names);
    for (const label of last.labels) {
        assert.equal(r.semantic.bindings.get(label)?.kind, SymbolKind.Label);
        const offset = r.source.text.indexOf(label.value + ':');
        assert.equal(r.ast.lookupSourceValue({ uri: r.source.uri, offset })?.element, label);
        const jump = r.resolutions.all.find(ref => ref.reference.kind === SymbolReferenceKind.JumpTarget
            && ref.reference.identifier.value === label.value);
        assert.equal(jump?.kind, 'bound');
        if (jump?.kind === 'bound') assert.equal(jump.declaration, label);
    }
    assert.deepEqual(r.semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
}

test('labels before repetition END preserve the delimiter, multiple labels and the following statement', () => {
    const r = analyze(`REPEAT
        IF FixedVar > 0 THEN GOTO NextRound; ELSE GOTO OtherMark; FIN;
        NextRound: OtherMark: /* comment */ END LoopName;
        FixedVar = 1;`);
    assert.deepEqual(r.problems, []);
    const all = descendants(r.ast);
    const loop = all.find((n): n is RepetitionNode => n instanceof RepetitionNode);
    assert.ok(loop);
    checkEndLabel(r, loop, ['NextRound', 'OtherMark']);
    assert.equal(loop.endIdentifier?.value, 'LoopName');
    const proc = all.find((n): n is ProcedureDeclarationNode => n instanceof ProcedureDeclarationNode);
    assert.ok(proc);
    assert.equal(proc.body.at(-2), loop);
    assert.equal(proc.body.at(-1)?.dumpLabel(), 'Assignment(=)');
});

test('a forward GOTO to a label before block END resolves without consuming the block name', () => {
    const r = analyze(`BEGIN
        GOTO BlockDone;
        BlockDone: END NamedBlock;
        RETURN;`);
    assert.deepEqual(r.problems, []);
    const block = descendants(r.ast).find((n): n is BlockNode => n instanceof BlockNode);
    assert.ok(block);
    checkEndLabel(r, block, ['BlockDone']);
    assert.equal(block.endIdentifier?.value, 'NamedBlock');
});

test('a label immediately before procedure END is retained and resolves as a jump target', () => {
    const r = analyze('GOTO ProcDone; ProcDone:');
    assert.deepEqual(r.problems, []);
    const proc = descendants(r.ast).find((n): n is ProcedureDeclarationNode => n instanceof ProcedureDeclarationNode);
    assert.ok(proc);
    checkEndLabel(r, proc, ['ProcDone']);
});

test('RTOS-UH M20/M21: labels before IF FIN and ELSE are valid jump targets', () => {
    const r = analyze(`IF FixedVar > 0 THEN
        GOTO ThenDone;
        ThenDone: ELSE
        GOTO ElseDone;
        ElseDone: FIN;
        FixedVar = 1;`);
    assert.deepEqual(r.problems, []);
    const node = descendants(r.ast).find((n): n is IfStatementNode => n instanceof IfStatementNode);
    assert.ok(node);
    assert.equal(node.elseKeyword?.value, 'ELSE');
    assert.equal(node.finKeyword?.value, 'FIN');
    for (const [body, name] of [[node.thenBody, 'ThenDone'], [node.elseBody, 'ElseDone']] as const) {
        const last = body.at(-1);
        assert.ok(last instanceof LabeledStatementNode);
        assert.equal(last.statement, undefined);
        assert.equal(last.labels[0]?.value, name);
        const jump = r.resolutions.all.find(ref => ref.reference.kind === SymbolReferenceKind.JumpTarget
            && ref.reference.identifier.value === name);
        assert.equal(jump?.kind, 'bound');
        if (jump?.kind === 'bound') assert.equal(jump.declaration, last.labels[0]);
    }
    assert.deepEqual(r.semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
});

test('RTOS-UH M22: label before CASE FIN does not consume FIN', () => {
    const r = analyze(`CASE FixedVar ALT GOTO CaseDone; CaseDone: FIN; FixedVar = 1;`);
    assert.deepEqual(r.problems, []);
    const node = r.cases[0];
    assert.equal(node?.finKeyword?.value, 'FIN');
    const last = node?.alternatives[0]?.body.at(-1);
    assert.ok(last instanceof LabeledStatementNode);
    assert.equal(last.statement, undefined);
    const jump = r.resolutions.all.find(ref => ref.reference.kind === SymbolReferenceKind.JumpTarget
        && ref.reference.identifier.value === 'CaseDone');
    assert.equal(jump?.kind, 'bound');
    if (jump?.kind === 'bound') assert.equal(jump.declaration, last.labels[0]);
    assert.deepEqual(r.semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
});

test('label before MODEND still requires a statement', () => {
    const r = analyze('Mark: MODEND;');
    assert.ok(r.problems.includes('Expected a statement after the label.'));
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DclDeclarationNode } from '../../ast/problem/declarations/dclDeclarationNode';
import { DclDeclarationSentenceNode } from '../../ast/problem/declarations/dclDeclarationSentenceNode';
import { InitElementNode } from '../../ast/problem/declarations/initElementNode';
import { InitializationAttributeNode } from '../../ast/problem/declarations/initializationAttributeNode';
import { ProblemDataAttributeNode } from '../../ast/problem/declarations/problemDataAttributeNode';
import { TypeDeclarationNode } from '../../ast/problem/declarations/typeDeclarationNode';
import { ConstantFixedExpressionNode } from '../../ast/problem/expressions/constantFixedExpressionNode';
import { ConstantFixedFactorNode } from '../../ast/problem/expressions/constantFixedFactorNode';
import type { ConstantFixedFactorOperand } from '../../ast/problem/expressions/constantFixedFactorNode';
import { ConstantFixedTermNode } from '../../ast/problem/expressions/constantFixedTermNode';
import { OneIdentifierOrListNode } from '../../ast/problem/identifiers/oneIdentifierOrListNode';
import { NamedTypeNode } from '../../ast/problem/types/namedTypeNode';
import type { ProblemDataTypeNode } from '../../ast/problem/types/problemDataTypeNode';
import { SimpleTypeNode } from '../../ast/problem/types/simpleTypeNode';
import { SourceValue } from '../../core/sourceValue';
import { FileSource } from '../../source/fileSource';
import { DeclarationAnalyzer } from '../declarationAnalyzer';
import { createEnvironment } from '../environment';
import { ScopeKind } from '../scope';
import type { MutableScope } from '../scope';
import { SemanticAnalysisState } from '../semanticAnalysisState';
import { SemanticConstantKind } from '../semanticConstantValue';
import { SemanticDiagnosticCode } from '../semanticDiagnostic';
import { SemanticTypeKind } from '../semanticType';
import { SymbolKind } from '../symbolKind';
import { resolveSymbol, resolveSymbolInCurrentScope } from '../symbolResolver';

const synthetic = (value: string) => SourceValue.synthetic(value);
function fixedExpression(operand: ConstantFixedFactorOperand): ConstantFixedExpressionNode {
    return new ConstantFixedExpressionNode(new ConstantFixedTermNode(
        new ConstantFixedFactorNode(undefined, operand, undefined), []), []);
}
function integer(value: string): ConstantFixedExpressionNode {
    return fixedExpression({ kind: 'integer', literal: synthetic(value), precision: undefined });
}
function identifier(name: SourceValue<string>): ConstantFixedExpressionNode {
    return fixedExpression({ kind: 'identifier', identifier: name });
}
function fixed(): SimpleTypeNode {
    return new SimpleTypeNode(synthetic('FIXED'), integer('15'));
}
function dcl(name: SourceValue<string>, type: ProblemDataTypeNode,
    expression: ConstantFixedExpressionNode): DclDeclarationNode {
    return new DclDeclarationNode(synthetic('DCL'), [new DclDeclarationSentenceNode(
        new OneIdentifierOrListNode(false, [name]), undefined,
        new ProblemDataAttributeNode(synthetic('INV'), type, undefined,
            new InitializationAttributeNode(synthetic('INIT'), [
                new InitElementNode({ kind: 'constantFixedExpression', expression })]))) ]);
}
function fixture() {
    const state = new SemanticAnalysisState();
    const analyzer = new DeclarationAnalyzer();
    const scope: MutableScope = { kind: ScopeKind.Module, parent: undefined, symbols: [] };
    return { state, analyzer, scope, empty: createEnvironment(scope, undefined) };
}

test('individual TYPE and DCL nodes share one state and preserve symbol identity without an AST root', () => {
    const { state, analyzer, scope, empty } = fixture();
    const base = new TypeDeclarationNode(synthetic('TYPE'), synthetic('Base'), undefined, fixed());
    const baseUse = synthetic('Base');
    const alias = new TypeDeclarationNode(synthetic('TYPE'), synthetic('Alias'), undefined, new NamedTypeNode(baseUse));
    const aliasUse = synthetic('Alias');
    const aName = synthetic('A');
    const a = dcl(aName, new NamedTypeNode(aliasUse), integer('3'));
    const aUse = synthetic('A');
    const bName = synthetic('B');
    const b = dcl(bName, fixed(), identifier(aUse));

    analyzer.indexTypeDeclaration(base, scope, state);
    const baseSymbol = state.typeSymbols.get(base);
    assert.ok(baseSymbol);
    assert.equal(resolveSymbol(empty, 'Base'), undefined);
    const afterBase = analyzer.analyzeTypeDeclaration(base, empty, state);
    analyzer.indexTypeDeclaration(alias, scope, state);
    const afterAlias = analyzer.analyzeTypeDeclaration(alias, afterBase, state);
    analyzer.indexDclDeclaration(a, scope, state);
    const afterA = analyzer.analyzeDclDeclaration(a, afterAlias, state);
    analyzer.indexDclDeclaration(b, scope, state);
    const afterB = analyzer.analyzeDclDeclaration(b, afterA, state);

    const aSymbol = resolveSymbol(afterB, 'A');
    const bSymbol = resolveSymbol(afterB, 'B');
    assert.ok(aSymbol?.kind === SymbolKind.DataObject && bSymbol?.kind === SymbolKind.DataObject);
    assert.equal(state.bindings.get(baseUse), baseSymbol);
    assert.equal(state.bindings.get(aliasUse), state.typeSymbols.get(alias));
    assert.equal(state.bindings.get(aName), aSymbol);
    assert.equal(state.bindings.get(aUse), aSymbol);
    assert.equal(state.bindings.get(bName), bSymbol);
    assert.equal(state.typeIndex.lookupInScope(scope, 'Base'), baseSymbol);
    assert.deepEqual(state.resolveUnderlyingType(aSymbol.type), { kind: SemanticTypeKind.Fixed, precision: 15 });
    assert.deepEqual(state.namedConstantValues.get(aSymbol), { kind: SemanticConstantKind.Fixed, value: 3n });
    assert.deepEqual(state.namedConstantValues.get(bSymbol), { kind: SemanticConstantKind.Fixed, value: 3n });
    assert.deepEqual(scope.symbols, [baseSymbol, state.typeSymbols.get(alias), aSymbol, bSymbol]);
    assert.equal(afterB.previous, afterA);
    assert.equal(resolveSymbol(afterAlias, 'A'), undefined);
    assert.equal(resolveSymbol(afterA, 'B'), undefined);
    assert.deepEqual(state.diagnostics, []);
});

test('DCL indexing alone does not make a future constant visible', () => {
    const { state, analyzer, scope, empty } = fixture();
    const source = new FileSource('file:///declarations.pearl', 'Later');
    const laterUse = new SourceValue('Later', { source, span: { start: 0, end: 5 } });
    const early = dcl(synthetic('Early'), fixed(), identifier(laterUse));
    const later = dcl(synthetic('Later'), fixed(), integer('7'));
    analyzer.indexDclDeclaration(early, scope, state);
    analyzer.indexDclDeclaration(later, scope, state);
    const afterEarly = analyzer.analyzeDclDeclaration(early, empty, state);
    const afterLater = analyzer.analyzeDclDeclaration(later, afterEarly, state);
    const earlySymbol = resolveSymbol(afterLater, 'Early');
    const laterSymbol = resolveSymbol(afterLater, 'Later');
    assert.ok(earlySymbol?.kind === SymbolKind.DataObject && laterSymbol?.kind === SymbolKind.DataObject);
    assert.equal(state.namedConstantValues.has(earlySymbol), false);
    assert.equal(state.bindings.has(laterUse), false);
    assert.deepEqual(state.namedConstantValues.get(laterSymbol), { kind: SemanticConstantKind.Fixed, value: 7n });
    assert.deepEqual(state.diagnostics.map(d => d.code), [SemanticDiagnosticCode.UnknownIdentifier]);
});

test('duplicate declarations keep the original symbol and do not register a second constant', () => {
    const { state, analyzer, scope, empty } = fixture();
    const source = new FileSource('file:///declarations.pearl', 'A A');
    const firstName = new SourceValue('A', { source, span: { start: 0, end: 1 } });
    const secondName = new SourceValue('A', { source, span: { start: 2, end: 3 } });
    const first = dcl(firstName, fixed(), integer('3'));
    const second = dcl(secondName, fixed(), integer('9'));
    analyzer.indexDclDeclaration(first, scope, state);
    const afterFirst = analyzer.analyzeDclDeclaration(first, empty, state);
    analyzer.indexDclDeclaration(second, scope, state);
    const afterSecond = analyzer.analyzeDclDeclaration(second, afterFirst, state);
    const original = resolveSymbol(afterFirst, 'A');
    assert.ok(original?.kind === SymbolKind.DataObject);
    assert.equal(afterSecond, afterFirst);
    assert.equal(state.declarationIndex.lookupInScope(scope, 'A')?.name, firstName);
    assert.deepEqual(scope.symbols, [original]);
    assert.deepEqual([...state.namedConstantValues], [[original, { kind: SemanticConstantKind.Fixed, value: 3n }]]);
    assert.equal(state.bindings.has(secondName), false);
    assert.deepEqual(state.diagnostics.map(d => d.code), [SemanticDiagnosticCode.DuplicateDeclaration]);
});

test('declaration analysis respects caller-owned shadowing decisions and local visibility', () => {
    const { state, analyzer, scope, empty } = fixture();
    const outer = dcl(synthetic('A'), fixed(), integer('3'));
    analyzer.indexDclDeclaration(outer, scope, state);
    const afterOuter = analyzer.analyzeDclDeclaration(outer, empty, state);
    const innerScope: MutableScope = { kind: ScopeKind.Procedure, parent: scope, symbols: [] };
    const inner = createEnvironment(innerScope, afterOuter);
    const shadowName = synthetic('A');
    const shadow = dcl(shadowName, fixed(), integer('9'));
    analyzer.indexDclDeclaration(shadow, innerScope, state);
    // The global shadowing check still belongs to the coordinating analyzer.
    state.rejectedDataDeclarations.add(shadowName);
    assert.equal(analyzer.analyzeDclDeclaration(shadow, inner, state), inner);
    const localName = synthetic('Local');
    const use = synthetic('A');
    const local = dcl(localName, fixed(), identifier(use));
    analyzer.indexDclDeclaration(local, innerScope, state);
    const afterLocal = analyzer.analyzeDclDeclaration(local, inner, state);
    const localSymbol = resolveSymbol(afterLocal, 'Local');
    assert.ok(localSymbol?.kind === SymbolKind.DataObject);
    assert.equal(resolveSymbol(afterOuter, 'Local'), undefined);
    assert.equal(resolveSymbolInCurrentScope(afterLocal, 'A'), undefined);
    assert.equal(resolveSymbolInCurrentScope(afterLocal, 'Local'), localSymbol);
    assert.equal(state.bindings.get(use), resolveSymbol(afterOuter, 'A'));
    assert.equal(state.bindings.has(shadowName), false);
    assert.deepEqual(innerScope.symbols, [localSymbol]);
    assert.deepEqual(state.namedConstantValues.get(localSymbol), { kind: SemanticConstantKind.Fixed, value: 3n });
});

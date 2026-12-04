// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { FormalParameterNode } from '../../ast/problem/declarations/formalParameterNode';
import { InitElementNode } from '../../ast/problem/declarations/initElementNode';
import { InitializationAttributeNode } from '../../ast/problem/declarations/initializationAttributeNode';
import { ProcedureDeclarationNode } from '../../ast/problem/declarations/procedureDeclarationNode';
import { ConstantFixedExpressionNode } from '../../ast/problem/expressions/constantFixedExpressionNode';
import { ConstantFixedFactorNode } from '../../ast/problem/expressions/constantFixedFactorNode';
import { ConstantFixedTermNode } from '../../ast/problem/expressions/constantFixedTermNode';
import { OneIdentifierOrListNode } from '../../ast/problem/identifiers/oneIdentifierOrListNode';
import { SimpleTypeNode } from '../../ast/problem/types/simpleTypeNode';
import { SourceValue } from '../../core/sourceValue';
import { FileSource } from '../../source/fileSource';
import type { Environment } from '../environment';
import { ProcedureParameterNameIndex } from '../procedureParameterNameIndex';
import { ScopeKind } from '../scope';
import { SemanticAnalysisState } from '../semanticAnalysisState';
import { SemanticConstantKind, SemanticInitialValueKind } from '../semanticConstantValue';
import { SemanticTypeKind } from '../semanticType';
import type { FixedType, ProcedureType } from '../semanticType';
import type { DataObjectSymbol, ProcedureSymbol } from '../symbol';
import { SymbolKind } from '../symbolKind';

const fixed: FixedType = { kind: SemanticTypeKind.Fixed, precision: 15 };
const synthetic = (value: string) => SourceValue.synthetic(value);

function integerTerm(value: string): ConstantFixedTermNode {
    return new ConstantFixedTermNode(new ConstantFixedFactorNode(undefined,
        { kind: 'integer', literal: synthetic(value), precision: undefined }, undefined), []);
}

function parameterIndex() {
    const name = synthetic('F');
    const parameter = new FormalParameterNode(new OneIdentifierOrListNode(false, [synthetic('Arg')]),
        undefined, undefined, new SimpleTypeNode(synthetic('FIXED'), undefined), undefined);
    const declaration = new ProcedureDeclarationNode(name, synthetic('PROC'), [parameter],
        undefined, undefined, undefined, [], synthetic('END'), undefined, synthetic(';'));
    const signature: ProcedureType = {
        kind: SemanticTypeKind.Procedure,
        parameters: [{ type: fixed, byIdentification: false, assignmentProtected: false }],
        hasResult: false, resultType: undefined, callingConvention: 'PEARL'
    };
    const symbol: ProcedureSymbol = { kind: SymbolKind.Procedure, name, signature, global: undefined };
    return { index: new ProcedureParameterNameIndex(declaration), symbol };
}

test('type and initialization resolvers work before the complete AST exists', () => {
    const state = new SemanticAnalysisState();
    const scope = { kind: ScopeKind.Module, parent: undefined, symbols: [] };
    const empty: Environment = { scope, previous: undefined, outer: undefined, introducedSymbols: [] };
    const type = state.typeResolver.resolve(new SimpleTypeNode(synthetic('FIXED'),
        new ConstantFixedExpressionNode(integerTerm('15'), [])), empty);
    assert.deepEqual(type, fixed);
    assert.ok(type);
    const a: DataObjectSymbol = { kind: SymbolKind.DataObject, name: synthetic('A'),
        type, assignmentProtected: true, global: undefined };
    const literal = new ConstantFixedExpressionNode(integerTerm('3'), []);
    const init = new InitializationAttributeNode(synthetic('INIT'), [
        new InitElementNode({ kind: 'constantFixedExpression', expression: literal })]);
    const initialization = state.initializationResolver.resolve(init, type, 1, empty);
    assert.ok(initialization);
    initialization.apply(a, 0, empty);
    const environment: Environment = { scope, previous: empty, outer: undefined, introducedSymbols: [a] };
    const use = synthetic('A');
    const expression = new ConstantFixedExpressionNode(new ConstantFixedTermNode(
        new ConstantFixedFactorNode(undefined, { kind: 'identifier', identifier: use }, undefined), []),
        [{ operator: synthetic('+'), term: integerTerm('1') }]);
    assert.equal(state.evaluateConstantFixedExpression(expression, environment), 4n);
    const constant = state.namedConstantValues.get(a);
    assert.deepEqual(constant, { kind: SemanticConstantKind.Fixed, value: 3n });
    assert.deepEqual(state.initialValues.get(a), {
        kind: SemanticInitialValueKind.Constant, values: [constant], elementCount: 1n
    });
    assert.equal(state.bindings.get(use), a);
    assert.deepEqual(state.diagnostics, []);

    // Supplying presentation metadata must not replace any early semantic result.
    state.setProcedureParameterNameIndex(parameterIndex().index);
    const result = state.createContext();
    assert.equal(result.bindings.get(use), a);
    assert.equal(result.namedConstantValues.get(a), constant);
    assert.deepEqual(result.constantFixedExpressionValues.get(expression),
        { kind: SemanticConstantKind.Fixed, value: 4n });
    assert.deepEqual(result.initialValues.get(a), state.initialValues.get(a));
});

test('argument diagnostics work with and without the late parameter-name index', () => {
    const state = new SemanticAnalysisState();
    const { index, symbol } = parameterIndex();
    const target = synthetic('F');
    const source = new FileSource('file:///argument.pearl', 'X');
    const argument = new SourceValue('X', { source, span: { start: 0, end: 1 } });
    state.bind(target, symbol);
    function report() {
        state.reportInvalidFunctionArgumentType(argument, target, 1, fixed,
            { kind: SemanticTypeKind.Float, precision: 23 });
        state.reportInvalidIdentificationArgument(argument, target, 1);
        state.reportCharacterTruncation(argument, 2, 4, { kind: 'argument', target, position: 1 });
    }
    report();
    assert.equal(state.diagnostics.length, 3);
    for (const diagnostic of state.diagnostics) {
        assert.match(diagnostic.message, /Argument 1 of 'F'/);
    }
    state.setProcedureParameterNameIndex(index);
    report();
    assert.equal(state.diagnostics.length, 6);
    for (const diagnostic of state.diagnostics.slice(3)) {
        assert.match(diagnostic.message, /Argument 1 \('Arg'\) of 'F'/);
    }
});

test('analysis options and mutable semantic results remain local to each state', () => {
    const state = new SemanticAnalysisState();
    const other = new SemanticAnalysisState();
    const source = new FileSource('file:///argument.pearl', 'X');
    const argument = new SourceValue('X', { source, span: { start: 0, end: 1 } });
    state.reportCharacterTruncation(argument, 2, 4, { kind: 'assignment' });
    other.reportCharacterTruncation(argument, 2, 4, { kind: 'assignment' });
    assert.equal(state.diagnostics.length, 1);
    assert.equal(other.diagnostics.length, 1);
    assert.notEqual(state.diagnostics, other.diagnostics);
    state.diagnostics.length = 0;
    assert.equal(other.diagnostics.length, 1);
    assert.notEqual(state.bindings, other.bindings);
    assert.notEqual(state.namedConstantValues, other.namedConstantValues);
    assert.notEqual(state.declarationIndex, other.declarationIndex);
    assert.notEqual(state.typeResolver, other.typeResolver);
});

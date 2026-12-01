// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { Lexer } from '../../lexer/lexer';
import { Parser } from '../../parser/parser';
import { ConditionalStack } from '../../preproc/conditionalStack';
import { MacroTable } from '../../preproc/macroTable';
import { Preprocessor } from '../../preproc/preprocessor';
import { PreprocessorContext } from '../../preproc/preprocessorContext';
import { PreprocessorConditionalBlockCollection } from '../../preproc/preprocessorConditionalBlockCollection';
import { PreprocessorConditionalBlockStack } from '../../preproc/preprocessorConditionalBlockStack';
import { FileSource } from '../../source/fileSource';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import type { Logger } from '../../utility/logging/logger';
import { SemanticAnalyzer } from '../semanticAnalyzer';
import { SemanticConstantKind } from '../semanticConstantValue';
import { SemanticDiagnosticCode, SemanticDiagnosticSeverity } from '../semanticDiagnostic';
import { SemanticTypeKind } from '../semanticType';
import type { SemanticSymbol } from '../symbol';
import { SymbolKind } from '../symbolKind';
import { SymbolReferenceCollector } from '../symbolReferenceCollector';
import { SymbolReferenceResolver } from '../symbolReferenceResolver';

const logger: Logger = { info() {}, warn() {}, error() {} };

function analyze(body: string) {
    const source = new FileSource('file:///constant-context.pearl',
        `P=MPC603; SC=2000; MODULE M; PROBLEM; ${body} MODEND;`);
    const problems = new ProblemCollection();
    const context = new PreprocessorContext({} as DocumentRegistry, new MacroTable(),
        new ConditionalStack(), new PreprocessorConditionalBlockStack());
    const stream = Preprocessor.create(new Lexer(source, problems, logger).tokenize(), source,
        context, problems, [], new PreprocessorConditionalBlockCollection(), logger);
    const ast = new Parser(stream, problems, logger).parse();
    assert.deepEqual(problems.toArray().map(problem => problem.message), []);
    const semantic = new SemanticAnalyzer().analyze(ast, context.activeBlockComments);
    const references = new SymbolReferenceResolver().resolve(
        new SymbolReferenceCollector().collect(ast), semantic);
    const errors = semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error);
    return { semantic, references, errors };
}

test('G02/G03: required FIXED constants and runtime parameters have distinct bindings', () => {
    const { semantic, references, errors } = analyze(`
        DCL PcVal INV FIXED INIT(3);
        PcProc: PROC(PcVal FIXED);
            DCL PcDerived INV FIXED INIT(PcVal);
            DCL PcCalc INV FIXED INIT(PcVal + 1);
            DCL PcArr(PcVal) FIXED;
            DCL Sized FIXED(PcVal + 12);
            PcVal = 9;
            PcArr(3) = PcVal;
            RETURN;
        END;`);
    assert.deepEqual(errors, []);
    const constants = [...semantic.namedConstantValues];
    const outer = constants.find(([symbol]) => symbol.name.value === 'PcVal')?.[0];
    assert.ok(outer);
    assert.deepEqual(constants.find(([symbol]) => symbol.name.value === 'PcDerived')?.[1],
        { kind: SemanticConstantKind.Fixed, value: 3n });
    assert.deepEqual(constants.find(([symbol]) => symbol.name.value === 'PcCalc')?.[1],
        { kind: SemanticConstantKind.Fixed, value: 4n });
    const symbols = [...semantic.bindings.values()];
    const array = symbols.find(symbol => symbol.name.value === 'PcArr');
    assert.ok(array?.kind === SymbolKind.DataObject && array.type.kind === SemanticTypeKind.Array);
    assert.deepEqual(array.type.dimensions, [{ lowerBound: 1n, upperBound: 3n }]);
    const sized = symbols.find(symbol => symbol.name.value === 'Sized');
    assert.ok(sized?.kind === SymbolKind.DataObject && sized.type.kind === SemanticTypeKind.Fixed);
    assert.equal(sized.type.precision, 15);
    const parameter = symbols.find(symbol => symbol.kind === SymbolKind.Parameter && symbol.name.value === 'PcVal');
    assert.ok(parameter);
    const uses = references.all.filter(r => r.reference.identifier.value === 'PcVal');
    assert.equal(uses.length, 6);
    for (const [index, use] of uses.entries()) {
        assert.equal(use.kind, 'bound');
        if (use.kind === 'bound') {
            const expected: SemanticSymbol = index < 4 ? outer : parameter;
            assert.equal(use.symbol, expected);
            assert.equal(use.declaration, expected.name);
            assert.equal(semantic.bindings.get(use.reference.identifier), expected);
        }
    }
});

test('G06: parameter without an outer named constant is still not a constant', () => {
    const { semantic, references, errors } = analyze(`
        PcProc: PROC(PcVal FIXED);
            DCL PcDerived INV FIXED INIT(PcVal);
        END;`);
    assert.deepEqual(errors.map(d => d.code), [SemanticDiagnosticCode.ExpectedNamedFixedConstant]);
    assert.equal(semantic.namedConstantValues.size, 0);
    const use = references.all.find(r => r.reference.identifier.value === 'PcVal');
    assert.ok(use?.kind === 'bound');
    assert.equal(use.symbol.kind, SymbolKind.Parameter);
});

test('runtime array index must not use a hidden outer constant', () => {
    const { errors } = analyze(`
        DCL Index INV FIXED INIT(100), Values(10) FIXED;
        Run: PROC(Index FIXED);
            Values(Index) = 1;
        END;
        Check: PROC;
            Values(Index) = 1;
        END;`);
    assert.deepEqual(errors.map(d => d.code), [SemanticDiagnosticCode.ConstantIndexOutOfBounds]);
    const error = errors[0]!;
    assert.match(error.message, /100/);
    assert.ok(error.location.span.start > error.location.source.text.indexOf('Check: PROC'));
});

test('named CHAR initialization uses the same constant-context lookup', () => {
    const { semantic, errors } = analyze(`
        DCL Letter INV CHAR(1) INIT('A');
        Run: PROC(Letter CHAR(1));
            DCL Copy INV CHAR(1) INIT(Letter);
        END;`);
    assert.deepEqual(errors, []);
    const copy = [...semantic.namedConstantValues].find(([symbol]) => symbol.name.value === 'Copy');
    assert.deepEqual(copy?.[1], { kind: SemanticConstantKind.Character, value: 'A' });
});

test('outer mutable objects do not replace the parameter binding on failure', () => {
    const { references, errors } = analyze(`
        DCL Val FIXED INIT(3);
        Run: PROC(Val FIXED);
            DCL Copy INV FIXED INIT(Val);
        END;`);
    assert.deepEqual(errors.map(d => d.code), [SemanticDiagnosticCode.ExpectedNamedFixedConstant]);
    const use = references.all.find(r => r.reference.identifier.value === 'Val');
    assert.ok(use?.kind === 'bound');
    assert.equal(use.symbol.kind, SymbolKind.Parameter);
});

test('IDENT parameters are not bypassed by the value-parameter exception', () => {
    const { references, errors } = analyze(`
        DCL Val INV FIXED INIT(3);
        Run: PROC(Val FIXED IDENT);
            DCL Copy INV FIXED INIT(Val);
        END;`);
    assert.deepEqual(errors.map(d => d.code), [SemanticDiagnosticCode.ExpectedNamedFixedConstant]);
    const use = references.all.find(r => r.reference.identifier.value === 'Val');
    assert.ok(use?.kind === 'bound');
    assert.equal(use.symbol.kind, SymbolKind.Identification);
});

test('a later outer declaration is not visible in an earlier constant context', () => {
    const { errors } = analyze(`
        Run: PROC(Val FIXED);
            DCL Copy INV FIXED INIT(Val);
        END;
        DCL Val INV FIXED INIT(3);`);
    assert.deepEqual(errors.map(d => d.code), [
        SemanticDiagnosticCode.DeclarationAfterProcedureOrTask,
        SemanticDiagnosticCode.ExpectedNamedFixedConstant
    ]);
});


test('constant lookup does not bypass a registered constant of the wrong kind', () => {
    const { references, errors } = analyze(`
        DCL Val INV CHAR(1) INIT('A');
        Run: PROC(Val FIXED);
            DCL Copy INV FIXED INIT(Val);
        END;`);
    assert.deepEqual(errors.map(d => d.code), [SemanticDiagnosticCode.ExpectedNamedFixedConstant]);
    const use = references.all.find(r => r.reference.identifier.value === 'Val');
    assert.ok(use?.kind === 'bound');
    assert.equal(use.symbol.kind, SymbolKind.DataObject);
});

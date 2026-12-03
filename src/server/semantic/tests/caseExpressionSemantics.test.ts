// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { AstNode } from '../../ast/astNode';
import { CaseStatementNode } from '../../ast/problem/statements/caseStatementNode';
import { CaseIndexRangeNode } from '../../ast/problem/statements/caseIndexRangeNode';
import { SemanticAnalyzer } from '../semanticAnalyzer';
import { SemanticDiagnosticCode, SemanticDiagnosticSeverity } from '../semanticDiagnostic';
import { SemanticTypeKind } from '../semanticType';
import { SymbolKind } from '../symbolKind';
import { ProblemCollection } from '../../core/problemCollection';
import { Lexer } from '../../lexer/lexer';
import { Parser } from '../../parser/parser';
import { Preprocessor } from '../../preproc/preprocessor';
import { ConditionalStack } from '../../preproc/conditionalStack';
import { MacroTable } from '../../preproc/macroTable';
import { PreprocessorContext } from '../../preproc/preprocessorContext';
import { PreprocessorConditionalBlockCollection } from '../../preproc/preprocessorConditionalBlockCollection';
import { PreprocessorConditionalBlockStack } from '../../preproc/preprocessorConditionalBlockStack';
import { FileSource } from '../../source/fileSource';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import type { Logger } from '../../utility/logging/logger';

const logger: Logger = { info() {}, warn() {}, error() {} };
function analyze(body: string) {
    const source = new FileSource('file:///case-expression.pearl',
        `P=MPC603; SC=2000; MODULE M; PROBLEM; R: PROC(I FIXED); ${body} END; MODEND;`);
    const problems = new ProblemCollection();
    const tokens = new Lexer(source, problems, logger).tokenize();
    const context = new PreprocessorContext(
        {} as DocumentRegistry, new MacroTable(), new ConditionalStack(),
        new PreprocessorConditionalBlockStack());
    const stream = Preprocessor.create(tokens, source, context, problems, [],
        new PreprocessorConditionalBlockCollection(), logger);
    const root = new Parser(stream, problems, logger).parse();
    const semantic = new SemanticAnalyzer().analyze(root);
    const statements: CaseStatementNode[] = [];
    const visit = (node: AstNode): void => {
        if (node instanceof CaseStatementNode) statements.push(node);
        for (const child of node.getChildren()) visit(child);
    };
    visit(root);
    return { root, source, statements, semantic,
        syntax: problems.toArray().map(p => p.message),
        codes: semantic.diagnostics.map(d => d.code).filter(code =>
            code !== SemanticDiagnosticCode.MissingProcessorSetting
            && code !== SemanticDiagnosticCode.MissingScModuleSize) };
}

test('positional CASE takes general FIXED expression and binds names', () => {
    const r = analyze('CASE I+1 ALT RETURN; ALT RETURN; FIN;');
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, []);
    assert.ok(r.statements[0].selector);
    assert.equal(r.semantic.expressionTypes.get(r.statements[0].selector!)?.kind,
        SemanticTypeKind.Fixed);
    const where = r.source.text.indexOf('I+1');
    const lookup = r.root.lookupSourceValue({uri:r.source.uri,offset:where});
    assert.equal(r.semantic.bindings.get(lookup!.element as any)?.kind, SymbolKind.Parameter);
});

test('positional CASE rejects FLOAT, BIT and CHAR selectors', () => {
    const r = analyze(`CASE I*1.0 ALT RETURN; FIN;
       CASE 'X' ALT RETURN; FIN; CASE '1'B ALT RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, Array(3).fill(SemanticDiagnosticCode.InvalidCaseSelector));
});

test('indexed FIXED CASE accepts negative, named INV bounds and arithmetic constants', () => {
    const r = analyze(`DCL Limit INV FIXED INIT(5);
       CASE I ALT (-2:Limit, 7+1) RETURN; OUT RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, []);
    assert.equal(r.statements[0].alternatives[0].ranges.length, 2);
    assert.ok(r.statements[0].alternatives[0].ranges[0] instanceof CaseIndexRangeNode);
});

test('indexed CASE allows CHAR(1) and single-character literal ranges', () => {
    const r = analyze(`DCL C CHAR(1);
       CASE C ALT ('A':'Z', '0') RETURN; OUT RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, []);
    assert.equal(r.statements[0].alternatives[0].ranges.length, 2);
});

test('indexed CASE rejects incompatible selector types', () => {
    const r = analyze(`DCL C CHAR(3);
       CASE C ALT ('A') RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseSelector]);
});

test('ALT bounds must match selector type; do not duplicate errors', () => {
    const r = analyze(`CASE I ALT ('A') RETURN; ALT (1.5) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseAlternativeType,
        SemanticDiagnosticCode.InvalidCaseAlternativeType]);
});

test('ALT cannot use a runtime variable even when FIXED', () => {
    const r = analyze(`CASE I ALT (I) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.NonConstantCaseAlternative]);
});

test('ALT reversed range is rejected', () => {
    const r = analyze(`CASE I ALT (9:2) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseRange]);
});

test('nested expression diagnoses and CASE branch RETURN work together', () => {
    const r = analyze(`DCL A(10) FIXED;
       CASE A(11) ALT (1) CASE I ALT RETURN; FIN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.ConstantIndexOutOfBounds]);
    assert.equal(r.statements.length, 2);
});

test('invalid assignment operator in CASE selector is diagnosed at token', () => {
    const r = analyze(`CASE I = 1 ALT RETURN; FIN;`);
    assert.equal(r.syntax.length, 1);
    assert.match(r.syntax[0], /Operator '='.*is not allowed/);
    assert.equal(r.statements[0].selector, undefined);
});

test('AST source lookup enters ALT range expression and resolves its constant name', () => {
    const r = analyze(`DCL N INV FIXED INIT(2); CASE I ALT (N:5) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    const where = r.source.text.indexOf('(N:5)') + 1;
    const lookup = r.root.lookupSourceValue({uri:r.source.uri,offset:where});
    assert.equal(lookup?.element.value, 'N');
    assert.equal(r.semantic.bindings.get(lookup!.element as any)?.kind, SymbolKind.DataObject);
});

test('indexed CASE recognizes named INV CHAR(1) constants', () => {
    const r = analyze(`DCL Letter INV CHAR(1) INIT('G'), Key CHAR(1);
       CASE Key ALT ('A':Letter) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, []);
});

test('CASE selector handles array references and function results', () => {
    const r = analyze(`DCL A(10) FIXED;
       CASE A(11) ALT (1) RETURN; FIN;
       CASE A(I) ALT (2) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.ConstantIndexOutOfBounds]);
});

test('ALT selector assignment operator generates parser diagnostic', () => {
    const r = analyze(`CASE I ALT (I=1) RETURN; FIN;`);
    assert.equal(r.syntax.length, 1);
    assert.match(r.syntax[0], /Operator '='.*is not allowed/);
});

test('RTOS-UH rejects FIXED(31) CASE selectors', () => {
    const r = analyze(`DCL Wide FIXED(31); CASE Wide ALT (65536(31)) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseSelector]);
});

test('indexed CASE reports repeated values and values covered by earlier ranges', () => {
    const r = analyze(`DCL RA(10) FIXED;
        CASE RA(I)+1
          ALT (1:5) RETURN;
          ALT (7, 9) RETURN;
          ALT ('Huhu') RETURN;
          ALT (8) RETURN;
          ALT (9) RETURN;
          ALT (I) RETURN;
          ALT (4) RETURN;
          OUT RETURN;
        FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [
        SemanticDiagnosticCode.InvalidCaseAlternativeType,
        SemanticDiagnosticCode.OverlappingCaseAlternative,
        SemanticDiagnosticCode.NonConstantCaseAlternative,
        SemanticDiagnosticCode.OverlappingCaseAlternative
    ]);
    const overlaps = r.semantic.diagnostics.filter(d =>
        d.code === SemanticDiagnosticCode.OverlappingCaseAlternative);
    assert.match(overlaps[0].message, /9/);
    assert.match(overlaps[1].message, /4/);
    assert.equal(overlaps[0].location.span.start, r.source.text.indexOf('ALT (9)') + 5);
    assert.equal(overlaps[1].location.span.start, r.source.text.indexOf('ALT (4)') + 5);
    assert.equal(overlaps[0].relatedLocations?.[0].location.span.start,
        r.source.text.indexOf('ALT (7, 9)') + 8);
    assert.equal(overlaps[1].relatedLocations?.[0].location.span.start,
        r.source.text.indexOf('ALT (1:5)') + 5);
});

test('overlaps are detected inside one ALT and for overlapping FIXED ranges', () => {
    const r = analyze(`CASE I
      ALT (1:5, 4, 8:12, 12) RETURN;
      ALT (3:9) RETURN;
      ALT (15:20) RETURN;
      ALT (21) RETURN;
    FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.RedundantCaseSelection,
        SemanticDiagnosticCode.RedundantCaseSelection, SemanticDiagnosticCode.OverlappingCaseAlternative]);
    const diagnostics = r.semantic.diagnostics.filter(d => (r.codes as readonly SemanticDiagnosticCode[]).includes(d.code));
    assert.deepEqual(diagnostics.map(d => d.severity), [SemanticDiagnosticSeverity.Warning,
        SemanticDiagnosticSeverity.Warning, SemanticDiagnosticSeverity.Warning]);
    assert.deepEqual(diagnostics.map(d => d.message), [
        'ALT selection value 4 overlaps a selection already covered by this ALT alternative.',
        'ALT selection value 12 overlaps a selection already covered by this ALT alternative.',
        'ALT range 3:9 overlaps another ALT alternative.'
    ]);
    assert.ok(diagnostics.every(d => d.relatedLocations?.[0]?.message === 'This selection value is already covered here.'));
});

test('named FIXED constants and arithmetic expressions compare by evaluated values', () => {
    const r = analyze(`DCL N INV FIXED INIT(4);
      CASE I ALT (1:5) RETURN; ALT (N+0) RETURN; ALT (2*2) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.OverlappingCaseAlternative,
        SemanticDiagnosticCode.OverlappingCaseAlternative]);
});

test('CHAR(1) ranges and named constants report overlapping selection values', () => {
    const r = analyze(`DCL Letter CHAR(1), Key INV CHAR(1) INIT('D');
      CASE Letter
        ALT ('A':'G') RETURN;
        ALT (Key) RETURN;
        ALT ('F':'Z') RETURN;
        ALT ('0':'9') RETURN;
      FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.OverlappingCaseAlternative,
        SemanticDiagnosticCode.OverlappingCaseAlternative]);
});

test('invalid ALT bounds and reversed ranges are not inserted into overlap index', () => {
    const r = analyze(`CASE I
      ALT (9:2) RETURN;
      ALT (I) RETURN;
      ALT ('X') RETURN;
      ALT (1:5) RETURN;
      ALT (6:8) RETURN;
    FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseRange,
        SemanticDiagnosticCode.NonConstantCaseAlternative,
        SemanticDiagnosticCode.InvalidCaseAlternativeType]);
});

test('independent and nested CASEs do not share the interval index', () => {
    const r = analyze(`CASE I ALT (1)
      CASE I ALT (1) RETURN; FIN;
      RETURN;
    FIN;
    CASE I ALT (1) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, []);
});

test('invalid FIXED(31) CASE still checks overlap without expanding intervals', () => {
    const r = analyze(`DCL Wide FIXED(31);
      CASE Wide
        ALT (0(31):2147483647(31)) RETURN;
        ALT (65536(31)) RETURN;
      FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseSelector,
        SemanticDiagnosticCode.OverlappingCaseAlternative]);
});


test('CASE accepts explicit FIXED(15) and rejects FIXED(31) even in positional form', () => {
    const r = analyze(`DCL Small FIXED(15), Wide FIXED(31);
      CASE Small ALT (1) RETURN; FIN;
      CASE Wide ALT RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseSelector]);
});

test('CLOCK-like ALT 12:34:56 does not silently pass as a FIXED range', () => {
    const r = analyze(`BEGIN DCL FX FIXED; CASE FX ALT (12:34:56) ; FIN; END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseAlternativeType]);
    const diagnostic = r.semantic.diagnostics.find(d => d.code === SemanticDiagnosticCode.InvalidCaseAlternativeType)!;
    assert.equal(diagnostic.location.span.start, r.source.text.indexOf('12:34:56'));
});

test('other temporal ALT expression forms also keep their diagnostic locations', () => {
    const r = analyze(`DCL FX FIXED;
        CASE FX ALT ((12:34:56)) RETURN; FIN;
        CASE FX ALT (5 SEC) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [
        SemanticDiagnosticCode.InvalidCaseAlternativeType,
        SemanticDiagnosticCode.InvalidCaseAlternativeType
    ]);
    const errors = r.semantic.diagnostics.filter(d => d.code === SemanticDiagnosticCode.InvalidCaseAlternativeType);
    assert.equal(errors[0].location.span.start, r.source.text.indexOf('12:34:56'));
    assert.equal(errors[1].location.span.start, r.source.text.indexOf('5 SEC'));
});


test('CASE automatically dereferences typed REF scalar selectors without changing expression type', () => {
    const r = analyze(`DCL RX REF FIXED, RC REF CHAR(1), RW REF FIXED(31);
        CASE RX ALT (1) RETURN; FIN;
        CASE RC ALT ('x') RETURN; FIN;
        CASE RW ALT (1) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseSelector]);
    assert.equal(r.semantic.expressionTypes.get(r.statements[0].selector!)?.kind,
        SemanticTypeKind.Reference);
    assert.equal(r.semantic.expressionTypes.get(r.statements[1].selector!)?.kind,
        SemanticTypeKind.Reference);
});

test('CASE does not assume a scalar value type for untyped REF or non-scalar targets', () => {
    const r = analyze(`DCL V REF STRUCT[], N REF CHAR(2);
        CASE V ALT (1) RETURN; FIN;
        CASE N ALT (1) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.InvalidCaseSelector,
        SemanticDiagnosticCode.InvalidCaseSelector]);
});


test('named constants with equal values in one ALT warn at the later name', () => {
    const r = analyze(`DCL HV_10 INV FIXED INIT(10), HV_10_CLOSE INV FIXED INIT(10),
        HV_10_KEEP INV FIXED INIT(1010), HV_11 INV FIXED INIT(11);
        CASE I ALT (HV_10, HV_10_CLOSE, HV_10_KEEP, HV_11) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.RedundantCaseSelection]);
    const d = r.semantic.diagnostics.find(d => d.code === SemanticDiagnosticCode.RedundantCaseSelection)!;
    assert.equal(d.severity, SemanticDiagnosticSeverity.Warning);
    assert.equal(d.location.span.start, r.source.text.lastIndexOf('HV_10_CLOSE'));
    assert.equal(d.relatedLocations?.[0]?.location.span.start, r.source.text.lastIndexOf('HV_10,'));
});

test('partially overlapping CHAR and FIXED ranges within one ALT are warnings', () => {
    const r = analyze(`DCL C CHAR(1);
        CASE C ALT ('A':'D', 'C':'F', 'F') RETURN; FIN;
        CASE I ALT (1:5, 3:8) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, Array(3).fill(SemanticDiagnosticCode.RedundantCaseSelection));
    assert.ok(r.semantic.diagnostics.filter(d => (r.codes as readonly SemanticDiagnosticCode[]).includes(d.code))
        .every(d => d.severity === SemanticDiagnosticSeverity.Warning && d.relatedLocations?.length === 1));
});

test('competing ALT takes priority even when an earlier range in the same ALT overlaps', () => {
    const r = analyze(`CASE I ALT (1:2) RETURN; ALT (3:5, 4, 2:4) RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [SemanticDiagnosticCode.RedundantCaseSelection,
        SemanticDiagnosticCode.OverlappingCaseAlternative]);
    const d = r.semantic.diagnostics.find(d => d.code === SemanticDiagnosticCode.OverlappingCaseAlternative)!;
    assert.equal(d.severity, SemanticDiagnosticSeverity.Warning);
    assert.equal(d.relatedLocations?.[0]?.location.span.start, r.source.text.indexOf('1:2'));
});


test('RTOS-UH M23-M28: repeated values and overlapping ranges in FIXED and CHAR CASE remain warnings', () => {
    const r = analyze(`DCL C CHAR(1);
        CASE I ALT (10, 10) RETURN; FIN;
        CASE I ALT (1:5, 3:8) RETURN; FIN;
        CASE I ALT (10) RETURN; ALT (10) RETURN; FIN;
        CASE I ALT (1:5) RETURN; ALT (3:8) RETURN; FIN;
        CASE C ALT ('A':'D', 'C':'F') RETURN; FIN;
        CASE C ALT ('A':'D') RETURN; ALT ('C':'F') RETURN; FIN;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.codes, [
        SemanticDiagnosticCode.RedundantCaseSelection,
        SemanticDiagnosticCode.RedundantCaseSelection,
        SemanticDiagnosticCode.OverlappingCaseAlternative,
        SemanticDiagnosticCode.OverlappingCaseAlternative,
        SemanticDiagnosticCode.RedundantCaseSelection,
        SemanticDiagnosticCode.OverlappingCaseAlternative
    ]);
    const overlaps = r.semantic.diagnostics.filter(d => (r.codes as readonly SemanticDiagnosticCode[]).includes(d.code));
    assert.equal(overlaps.length, 6);
    assert.ok(overlaps.every(d => d.severity === SemanticDiagnosticSeverity.Warning && d.relatedLocations?.length === 1));
});

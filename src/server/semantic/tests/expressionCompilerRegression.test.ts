// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { AstNode } from '../../ast/astNode';
import { ReturnStatementNode } from '../../ast/problem/statements/returnStatementNode';
import { NameExpressionNode } from '../../ast/problem/expressions/nameExpressionNode';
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
import { SemanticDiagnosticCode, SemanticDiagnosticSeverity } from '../semanticDiagnostic';
import { SemanticTypeKind } from '../semanticType';
import { CallSignatureIndex } from '../callSignatureIndex';
import { SymbolReferenceCollector } from '../symbolReferenceCollector';
import { SymbolReferenceResolver } from '../symbolReferenceResolver';
import { AstLookupResultDocumentationProvider } from '../../documentation/astLookupResultDocumentationProvider';

const logger: Logger = { info() {}, warn() {}, error() {} };
function analyze(body: string) {
    const source = new FileSource('file:///expression-compiler-regression.pearl',
        `P=MPC603; SC=2000; MODULE M; PROBLEM; ${body} MODEND;`);
    const problems = new ProblemCollection();
    const context = new PreprocessorContext(
        {} as DocumentRegistry, new MacroTable(), new ConditionalStack(),
        new PreprocessorConditionalBlockStack());
    const stream = Preprocessor.create(new Lexer(source, problems, logger).tokenize(), source,
        context, problems, [], new PreprocessorConditionalBlockCollection(), logger);
    const ast = new Parser(stream, problems, logger).parse();
    const semantic = new SemanticAnalyzer().analyze(ast);
    const returns: ReturnStatementNode[] = [];
    const visit = (node: AstNode): void => {
        if (node instanceof ReturnStatementNode) returns.push(node);
        for (const child of node.getChildren()) visit(child);
    };
    visit(ast);
    const hover = (fragment: string, offset = 0) => {
        const position = { uri: source.uri, offset: source.text.indexOf(fragment) + offset };
        const lookup = ast.lookupSourceValue(position);
        assert.ok(lookup, `No AST element at ${fragment}`);
        const signatures = new CallSignatureIndex(ast, semantic, context.activeBlockComments);
        return AstLookupResultDocumentationProvider.getDocumentation(lookup, semantic, signatures);
    };
    return { source, ast, semantic, returns, hover,
        syntax: problems.toArray().map(p => p.message),
        errors: semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error) };
}

test('RETURN(NIL) is accepted for a reference result with a named target type', () => {
    const r = analyze(`TYPE HS STRUCT[Value FIXED];
        NP: PROC RETURNS(REF HS); RETURN(NIL); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
    assert.equal(r.returns[0].expression?.dumpLabel(), 'LiteralExpression(NIL)');
});

test('NIL is also accepted for a reference result through a TYPE alias', () => {
    const r = analyze(`TYPE HS STRUCT[Value FIXED]; TYPE Ptr REF HS;
        NP: PROC RETURNS(Ptr); RETURN((NIL)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
});

test('RETURN(NIL) is rejected for a scalar result at the NIL literal', () => {
    const r = analyze('R: PROC RETURNS(FIXED); RETURN(NIL); END;');
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors.map(d => d.code), [SemanticDiagnosticCode.InvalidReturnType]);
    assert.equal(r.source.text.slice(r.errors[0].location.span.start, r.errors[0].location.span.end), 'NIL');
});

test('LEN and MID are typed through builtin catalog and documented in hover', () => {
    const r = analyze(`DCL Text CHAR(20); DCL (Start, EndIndex) FIXED;
        R: PROC RETURNS(FIXED); RETURN(LEN(Text)); END;
        R2: PROC RETURNS(CHAR(255)); RETURN(MID(Text, Start, EndIndex)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.semantic.expressionTypes.get(r.returns[0].expression!),
        { kind: SemanticTypeKind.Fixed, precision: 15 });
    assert.deepEqual(r.semantic.expressionTypes.get(r.returns[1].expression!),
        { kind: SemanticTypeKind.Character, length: undefined });
    assert.match(r.hover('LEN(Text)')!, /RTOS-UH built-in function/);
    assert.match(r.hover('LEN(Text)')!, /Signature.*`LEN\([^)]*CHAR\(\*\)(?! IDENT)/);
    assert.match(r.hover('LEN(Text)')!, /Expression type/);
    assert.match(r.hover('MID(Text, Start, EndIndex)')!, /Extracts a substring/);
    const name = r.returns[0].expression as NameExpressionNode;
    assert.ok(r.semantic.builtinBindings.get(name.segments[0].identifier));
    assert.equal(r.semantic.bindings.has(name.segments[0].identifier), false);
});

test('ST accesses DATION through the shared builtin catalog', () => {
    const r = analyze(`SPC File DATION INOUT ALPHIC GLOBAL;
        R: PROC RETURNS(FIXED); RETURN(ST(File)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
    assert.match(r.hover('ST(File)')!, /status of a dation/);
    assert.deepEqual(r.semantic.expressionTypes.get(r.returns[0].expression!),
        { kind: SemanticTypeKind.Fixed, precision: 15 });
});

test('invalid builtin arity and argument types have specific diagnostics', () => {
    const r = analyze(`DCL Text CHAR(10); R: PROC RETURNS(FIXED);
        RETURN(LEN()); RETURN(LEN(3)); RETURN(LEN(Text)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors.map(d => d.code), [
        SemanticDiagnosticCode.InvalidCallArity,
        SemanticDiagnosticCode.InvalidBuiltinArgumentType
    ]);
});

test('RTOS-UH: Pi variable and PI builtin remain distinct case-sensitive names', () => {
    const r = analyze(`DCL Pi FLOAT;
        R: PROC RETURNS(FLOAT);
            RETURN(Pi + PI(1.0));
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
    assert.deepEqual([...r.semantic.builtinBindings].map(([source, builtin]) =>
        [source.value, builtin.name]), [['PI', 'PI']]);
    assert.deepEqual(r.semantic.expressionTypes.get(r.returns[0].expression!),
        { kind: SemanticTypeKind.Float, precision: 23 });
    assert.doesNotMatch(r.hover('Pi + PI')!, /RTOS-UH built-in function/);
    assert.match(r.hover('PI(1.0)')!, /RTOS-UH built-in function/);
});

test('undeclared Pi is not silently reinterpreted as the builtin PI', () => {
    const r = analyze(`R: PROC RETURNS(FLOAT); RETURN(Pi); END;`);
    assert.deepEqual(r.syntax, []);
    assert.equal(r.semantic.builtinBindings.size, 0);
    assert.ok(r.errors.some(error => error.code === SemanticDiagnosticCode.UnknownIdentifier));
    assert.ok(!r.errors.some(error => error.code === SemanticDiagnosticCode.InvalidCallArity));
});

test('user-defined function shadows intrinsic name', () => {
    const r = analyze(`LEN: PROC(I FIXED) RETURNS(FIXED); RETURN(I); END;
        R: PROC RETURNS(FIXED); RETURN(LEN(3)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
    assert.equal(r.semantic.builtinBindings.size, 0);
    assert.doesNotMatch(r.hover('LEN(3)')!, /RTOS-UH built-in function/);
});

test('IF expressions are explicitly unsupported in RETURN', () => {
    const r = analyze(`R: PROC RETURNS(FIXED); RETURN(IF 1 == 1 THEN 1 ELSE 2 FIN); END;`);
    assert.ok(r.syntax.some(message => /does not support conditional IF expressions/.test(message)));
});

test('IF expressions are explicitly unsupported in buffered WHILE expressions', () => {
    const r = analyze(`R: PROC; WHILE (IF 1 == 1 THEN '1'B ELSE '0'B FIN)
        REPEAT RETURN; END; END;`);
    assert.ok(r.syntax.some(message => /does not support conditional IF expressions/.test(message)));
});


test('parentheses around NIL preserve the reference return rule', () => {
    const r = analyze('R: PROC RETURNS(REF FIXED); RETURN((NIL)); END;');
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
});

test('parentheses around NIL do not hide a scalar return mismatch', () => {
    const r = analyze('R: PROC RETURNS(FIXED); RETURN((NIL)); END;');
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors.map(d => d.code), [SemanticDiagnosticCode.InvalidReturnType]);
});

test('user-defined ABS overrides parenthesized monadic ABS and has an ordinary symbol binding', () => {
    const r = analyze(`ABS: PROC(X FLOAT) RETURNS(FLOAT); RETURN(X); END;
        R: PROC RETURNS(FLOAT); RETURN(ABS(7.0)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
    const call = r.returns[1].expression;
    assert.ok(call instanceof NameExpressionNode);
    const symbol = r.semantic.bindings.get(call.segments[0].identifier);
    assert.ok(symbol);
    assert.equal(symbol.name.value, 'ABS');
    assert.deepEqual(r.semantic.expressionTypes.get(call),
        { kind: SemanticTypeKind.Float, precision: undefined });
    assert.doesNotMatch(r.hover('ABS(7.0)')!, /# Monadic operator/i);
    const resolutions = new SymbolReferenceResolver().resolve(
        new SymbolReferenceCollector().collect(r.ast), r.semantic);
    const reference = resolutions.all.find(value => value.reference.identifier === call.segments[0].identifier);
    assert.equal(reference?.kind, 'bound');
});

test('parenthesized monadic operators still work when not shadowed', () => {
    const r = analyze(`R: PROC RETURNS(FIXED); RETURN(ABS(-7)); END;
        S: PROC RETURNS(FIXED); RETURN(ROUND(2.5)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.semantic.expressionTypes.get(r.returns[0].expression!),
        { kind: SemanticTypeKind.Fixed, precision: 15 });
    assert.deepEqual(r.semantic.expressionTypes.get(r.returns[1].expression!),
        { kind: SemanticTypeKind.Fixed, precision: 15 });
    assert.match(r.hover('ABS(-7)')!, /# Monadic operator/);
    const first = r.returns[0].expression as NameExpressionNode;
    assert.ok(r.semantic.monadicOperatorBindings.has(first.segments[0].identifier));
    const resolutions = new SymbolReferenceResolver().resolve(
        new SymbolReferenceCollector().collect(r.ast), r.semantic);
    const reference = resolutions.all.find(value => value.reference.identifier === first.segments[0].identifier);
    assert.equal(reference?.kind, 'monadicOperator');
});

test('shadowing does not silently fall back to an operator when a data name is not callable', () => {
    const r = analyze(`DCL ABS FIXED; R: PROC RETURNS(FIXED); RETURN(ABS(7)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors.map(error => error.code), [SemanticDiagnosticCode.InvalidNameSuffix]);
});

test('parenthesized intrinsic monadic form reports invalid arity without a name error', () => {
    const r = analyze(`R: PROC RETURNS(FIXED); RETURN(ABS(1, 2)); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.errors.map(error => error.code), [SemanticDiagnosticCode.InvalidCallArity]);
});

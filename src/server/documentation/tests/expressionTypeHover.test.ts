// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { Lexer } from '../../lexer/lexer';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { EarlySemanticPass } from '../../semantic/earlySemanticPass';
import { SemanticAnalysisState } from '../../semantic/semanticAnalysisState';
import { encodeSemanticGraph, decodeSemanticGraph } from '../../utility/transport/semanticGraphTransport';
import { Parser } from '../../parser/parser';
import { Preprocessor } from '../../preproc/preprocessor';
import { ConditionalStack } from '../../preproc/conditionalStack';
import { MacroTable } from '../../preproc/macroTable';
import { PreprocessorContext } from '../../preproc/preprocessorContext';
import { PreprocessorConditionalBlockCollection } from '../../preproc/preprocessorConditionalBlockCollection';
import { PreprocessorConditionalBlockStack } from '../../preproc/preprocessorConditionalBlockStack';
import { SemanticAnalyzer } from '../../semantic/semanticAnalyzer';
import type { SemanticContext } from '../../semantic/semanticContext';
import { SemanticDiagnosticSeverity } from '../../semantic/semanticDiagnostic';
import { FileSource } from '../../source/fileSource';
import type { AstNode } from '../../ast/astNode';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import type { Logger } from '../../utility/logging/logger';
import { AstLookupResultDocumentationProvider } from '../astLookupResultDocumentationProvider';

const logger: Logger = { info() {}, warn() {}, error() {} };

function build(body: string) {
    const source = new FileSource('file:///expression-hover.pearl',
        `MODULE M; PROBLEM; ${body} MODEND;`);
    const problems = new ProblemCollection();
    const lexer = new Lexer(source, problems, logger);
    const context = new PreprocessorContext(
        {} as DocumentRegistry, new MacroTable(), new ConditionalStack(),
        new PreprocessorConditionalBlockStack());
    const stream = Preprocessor.create(lexer.tokenize(), source, context, problems, [],
        new PreprocessorConditionalBlockCollection(), logger);
    const ast = new Parser(stream, problems, logger).parse();
    const semantic = new SemanticAnalyzer().analyze(ast);
    assert.deepEqual(problems.toArray().map(p => p.message), []);
    return { source, ast, semantic };
}

function hoverAt(
    source: FileSource, ast: AstNode, semantic: SemanticContext | undefined,
    text: string, within: string, offsetInWithin: number
): string | undefined {
    const start = source.text.indexOf(within);
    assert.ok(start >= 0, `Missing source fragment: ${within}`);
    assert.equal(source.text.substring(start, start + within.length), within);
    const position = { uri: source.uri, offset: start + offsetInWithin };
    const result = ast.lookupSourceValue(position);
    assert.ok(result, `Missing AST lookup at: ${text}`);
    return AstLookupResultDocumentationProvider.getDocumentation(result, semantic);
}

test('RETURN arithmetic shows operand and operator types via AST hover', () => {
    const { source, ast, semantic } = build(`RetTest: PROC(A FIXED) RETURNS(FIXED);
        RETURN(A + 2*3); END;`);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    const fragment = 'A + 2*3';
    const name = hoverAt(source, ast, semantic, 'A', fragment, 0);
    assert.match(name!, /\*\*Symbol:\*\* parameter/);
    assert.match(name!, /\*\*Type:\*\* `FIXED`/);
    assert.doesNotMatch(name!, /\*\*Expression type:\*\*/);
    const plus = hoverAt(source, ast, semantic, '+', fragment, 2);
    assert.match(plus!, /# Dyadic operator/);
    assert.match(plus!, /\*\*Expression type:\*\* `FIXED\(15\)`/);
    const times = hoverAt(source, ast, semantic, '*', fragment, 5);
    assert.match(times!, /\*\*Expression type:\*\* `FIXED\(15\)`/);
    const literal = hoverAt(source, ast, semantic, '2', fragment, 4);
    assert.match(literal!, /# Literal/);
    assert.match(literal!, /\*\*Expression type:\*\* `FIXED\(15\)`/);
});

test('Hover distinguishes declared FIXED operand from FLOAT expression result', () => {
    const { source, ast, semantic } = build(`F: PROC(A FIXED) RETURNS(FLOAT);
        RETURN(A + 1.5); END;`);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    const name = hoverAt(source, ast, semantic, 'A', 'A + 1.5', 0);
    const operator = hoverAt(source, ast, semantic, '+', 'A + 1.5', 2);
    assert.doesNotMatch(name!, /\*\*Expression type:\*\*/);
    assert.match(operator!, /\*\*Expression type:\*\* `FLOAT\(23\)`/);
});

test('Monadic and grouped expressions expose their own inferred type', () => {
    const { source, ast, semantic } = build(`F: PROC(A FIXED) RETURNS(FIXED);
        RETURN(-(A + 1)); END;`);
    const within = '-(A + 1)';
    const minus = hoverAt(source, ast, semantic, '-', within, 0);
    const opening = hoverAt(source, ast, semantic, '(', within, 1);
    const plus = hoverAt(source, ast, semantic, '+', within, 4);
    assert.match(minus!, /# Monadic operator/);
    assert.match(minus!, /\*\*Expression type:\*\* `FIXED\(15\)`/);
    assert.match(opening!, /# Parenthesized expression/);
    assert.match(opening!, /\*\*Expression type:\*\* `FIXED\(15\)`/);
    assert.match(plus!, /\*\*Expression type:\*\* `FIXED\(15\)`/);
});

test('Failed typing still documents operator without inventing a result type', () => {
    const { source, ast, semantic } = build(`F: PROC(A FIXED) RETURNS(FIXED);
        RETURN(A + 'text'); END;`);
    const invalid = hoverAt(source, ast, semantic, '+', "A + 'text'", 2);
    assert.match(invalid!, /# Dyadic operator/);
    assert.doesNotMatch(invalid!, /\*\*Expression type:\*\*/);
    const literal = hoverAt(source, ast, semantic, 'text', "A + 'text'", 4);
    assert.match(literal!, /\*\*Expression type:\*\* `CHAR\(4\)`/);
});

test('Parser-only hover works without semantic context', () => {
    const { source, ast } = build(`F: PROC RETURNS(FIXED);
        RETURN(1 + 2); END;`);
    const plus = hoverAt(source, ast, undefined, '+', '1 + 2', 2);
    assert.match(plus!, /# Dyadic operator/);
    assert.doesNotMatch(plus!, /\*\*Expression type:\*\*/);
});

test('Unresolved identifier has no guessed type in hover', () => {
    const { source, ast, semantic } = build(`F: PROC RETURNS(FIXED);
        RETURN(Unknown + 2); END;`);
    const identifier = hoverAt(source, ast, semantic, 'Unknown', 'Unknown + 2', 0);
    assert.match(identifier!, /# Identifier/);
    assert.doesNotMatch(identifier!, /\*\*Expression type:\*\*/);
    const operator = hoverAt(source, ast, semantic, '+', 'Unknown + 2', 8);
    assert.match(operator!, /# Dyadic operator/);
    assert.doesNotMatch(operator!, /\*\*Expression type:\*\*/);
});

test('Hover distinguishes local, module and global data objects from parameters', () => {
    const { source, ast, semantic } = build(`
        DCL ModVar FIXED;
        DCL Exported FIXED GLOBAL;
        RetTest: PROC(A FIXED) RETURNS(FIXED);
            DCL F8 (10) FIXED;
            RETURN(A + F8(1) + ModVar + Exported);
        END;`);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    const expression = 'A + F8(1) + ModVar + Exported';
    assert.match(hoverAt(source, ast, semantic, 'A', expression, 0)!, /\*\*Symbol:\*\* parameter/);
    assert.match(hoverAt(source, ast, semantic, 'F8', expression, expression.indexOf('F8'))!,
        /\*\*Symbol:\*\* local variable/);
    assert.match(hoverAt(source, ast, semantic, 'ModVar', expression, expression.indexOf('ModVar'))!,
        /\*\*Symbol:\*\* module variable/);
    assert.match(hoverAt(source, ast, semantic, 'Exported', expression, expression.indexOf('Exported'))!,
        /\*\*Symbol:\*\* global variable/);
});


// The same bound declaration data must be visible at declarations and uses.
function assertValueOnce(documentation: string | undefined, label: string, value: string) {
    assert.ok(documentation);
    assert.ok(documentation.includes(`**${label}:** \`${value}\``), documentation);
    assert.equal(documentation.split(`**${label}:**`).length - 1, 1);
}

test('named INV constant hover shows its evaluated value at declaration and ordinary use', () => {
    const { source, ast, semantic } = build(`DCL HV_10 INV FIXED INIT(2*5);
        F: PROC RETURNS(FIXED); RETURN(HV_10); END;`);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    for (const [fragment, offset] of [['HV_10 INV', 0], ['RETURN(HV_10)', 7]] as const) {
        const doc = hoverAt(source, ast, semantic, 'HV_10', fragment, offset);
        assertValueOnce(doc, 'Evaluated value', '10');
        assert.doesNotMatch(doc!, /\*\*Initial value/);
    }
});

test('mutable initial values are not runtime values and missing or invalid values are not invented', () => {
    const { source, ast, semantic } = build(`DCL Value FIXED INIT(0);
        DCL Plain FIXED; DCL Bad FIXED INIT('abc');
        F: PROC RETURNS(FIXED); Value = 9; RETURN(Value + Plain + Bad); END;`);
    for (const [fragment, offset] of [['Value FIXED', 0], ['Value = 9', 0], ['Value + Plain', 0]] as const) {
        const doc = hoverAt(source, ast, semantic, 'Value', fragment, offset);
        assertValueOnce(doc, 'Initial value', '0');
        assert.doesNotMatch(doc!, /\*\*Evaluated value/);
    }
    for (const [fragment, offset] of [['Plain + Bad', 0], ['Plain + Bad', 8]] as const) {
        assert.doesNotMatch(hoverAt(source, ast, semantic, fragment, fragment, offset)!,
            /\*\*(Initial values?|Evaluated value):/);
    }
    assert.doesNotMatch(hoverAt(source, ast, undefined, 'Value', 'Value + Plain', 0)!, /\*\*Initial value/);
});

test('array and reference INIT hover describes the declaration, including repeated elements and NIL', () => {
    const { source, ast, semantic } = build(`DCL Values(3) FIXED INIT(2,3);
        DCL Target FIXED; DCL Ptr REF FIXED INIT(Target); DCL EmptyPtr REF FIXED INIT(NIL);
        F: PROC; Values(2) = 7; Ptr = EmptyPtr; END;`);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    for (const fragment of ['Values(3)', 'Values(2)']) {
        assertValueOnce(hoverAt(source, ast, semantic, 'Values', fragment, 0), 'Initial values', '2, 3, 3');
    }
    for (const fragment of ['Ptr REF FIXED INIT(Target)', 'Ptr = EmptyPtr']) {
        assertValueOnce(hoverAt(source, ast, semantic, 'Ptr', fragment, 0), 'Initial value', 'Target');
    }
    assertValueOnce(hoverAt(source, ast, semantic, 'EmptyPtr', 'Ptr = EmptyPtr', 6), 'Initial value', 'NIL');
});

test('SEMA PRESET hover uses the same value at declaration and REQUEST', () => {
    const { source, ast, semantic } = build(`DCL Gate SEMA PRESET(2);
        T: TASK; REQUEST Gate; RELEASE Gate; END;`);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    for (const [fragment, offset] of [['Gate SEMA', 0], ['REQUEST Gate', 8], ['RELEASE Gate', 8]] as const) {
        assertValueOnce(hoverAt(source, ast, semantic, 'Gate', fragment, offset), 'PRESET value', '2');
    }
});

test('DEFINE and compiler constants share semantic value documentation after graph transport', () => {
    const source = new FileSource('file:///define-hover.P', `MODULE M; PROBLEM;
        #DEFINE Limit = 2*5;
        F: PROC RETURNS(FIXED); RETURN(Limit + P_PPC); END; MODEND;`);
    const problems = new ProblemCollection();
    const early = new EarlySemanticPass(new SemanticAnalysisState({ compilerFamily: 'powerpc' }));
    const ast = new Parser(new LexerTokenStream(source, problems, logger), problems, logger, early,
        { processDirective() {} }).parse();
    const semantic = new SemanticAnalyzer().analyzeWithState(ast, early.finish());
    assert.deepEqual(problems.toArray().map(p => p.message), []);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    const restored = decodeSemanticGraph(structuredClone(encodeSemanticGraph(ast, semantic, [source])));
    for (const [root, context] of [[ast, semantic], [restored.ast.root, restored.context]] as const) {
        for (const [fragment, offset, value] of [['Limit =', 0, '10'], ['Limit + P_PPC', 0, '10'],
            ['Limit + P_PPC', 8, '1']] as const) {
            assertValueOnce(hoverAt(source, root, context, fragment, fragment, offset), 'Evaluated value', value);
        }
        assert.doesNotMatch(hoverAt(source, root, context, '#DEFINE', '#DEFINE', 0)!, /\*\*Evaluated value/);
    }
});

test('expression hover removes identical declared types but keeps array element and dynamic builtin types after transport', () => {
    const { source, ast, semantic } = build(`DCL A(4) FIXED(31);
        F: PROC(V FIXED(31)) RETURNS(FIXED(31)); RETURN(A(2) + V); END;
        G: PROC RETURNS(FLOAT(55)); RETURN(SIN(1.0(55))); END;`);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    const restored = decodeSemanticGraph(structuredClone(encodeSemanticGraph(ast, semantic, [source])));
    for (const [root, context] of [[ast, semantic], [restored.ast.root, restored.context]] as const) {
        const array = hoverAt(source, root, context, 'A', 'A(2) + V', 0)!;
        assert.match(array, /\*\*Type:\*\* `ARRAY\(4\) OF FIXED\(31\)`/);
        assert.match(array, /\*\*Expression type:\*\* `FIXED\(31\)`/);
        const param = hoverAt(source, root, context, 'V', 'A(2) + V', 7)!;
        assert.match(param, /\*\*Type:\*\* `FIXED\(31\)`/);
        assert.doesNotMatch(param, /\*\*Expression type:\*\*/);
        const builtin = hoverAt(source, root, context, 'SIN', 'SIN(1.0(55))', 0)!;
        assert.match(builtin, /\*\*Expression type:\*\* `FLOAT\(55\)`/);
        const plus = hoverAt(source, root, context, '+', 'A(2) + V', 5)!;
        assert.match(plus, /Addition\./);
    }
});

test('literal hover preserves backticks in a character literal', () => {
    const { source, ast, semantic } = build("F: PROC RETURNS(CHAR(3)); RETURN('a`b'); END;");
    const literal = hoverAt(source, ast, semantic, 'a`b', "'a`b'", 1)!;
    assert.ok(literal.includes("``'a`b'``"), literal);
    assert.match(literal, /\*\*Expression type:\*\* `CHAR\(3\)`/);
});


test('RETURN hover shows the declared result type, not the actual expression type', () => {
    const { source, ast, semantic } = build(`F: PROC RETURNS(FIXED(31)); RETURN(1); END;
        RefResult: PROC RETURNS(REF CHAR(3)); RETURN(NIL); END;
        H: PROC RETURNS(FIXED(31)); RETURN('bad'); END;
        P: PROC; RETURN; END;`);
    const restored = decodeSemanticGraph(structuredClone(encodeSemanticGraph(ast, semantic, [source])));
    for (const [root, context] of [[ast, semantic], [restored.ast.root, restored.context]] as const) {
        for (const [fragment, type] of [['RETURN(1)', 'FIXED(31)'],
            ['RETURN(NIL)', 'REF CHAR(3)'], ["RETURN('bad')", 'FIXED(31)']] as const) {
            assertValueOnce(hoverAt(source, root, context, 'RETURN', fragment, 0), 'Expected result type', type);
        }
        assert.doesNotMatch(hoverAt(source, root, context, 'RETURN', 'RETURN;', 0)!, /Expected result type/);
    }
    assert.doesNotMatch(hoverAt(source, ast, undefined, 'RETURN', 'RETURN(1)', 0)!, /Expected result type/);
});

test('RETURN hover uses the exact enclosing operator signature after transport', () => {
    const { source, ast, semantic } = build(`OPERATOR +(A FIXED(31), B FIXED(31)) RETURNS(FIXED(31));
        RETURN(A); END;
        OPERATOR +(A FLOAT(55), B FLOAT(55)) RETURNS(FLOAT(55)); RETURN(B); END;`);
    assert.deepEqual(semantic.diagnostics.filter(d => d.severity === SemanticDiagnosticSeverity.Error), []);
    const restored = decodeSemanticGraph(structuredClone(encodeSemanticGraph(ast, semantic, [source])));
    for (const [root, context] of [[ast, semantic], [restored.ast.root, restored.context]] as const) {
        assertValueOnce(hoverAt(source, root, context, 'RETURN', 'RETURN(A)', 0), 'Expected result type', 'FIXED(31)');
        assertValueOnce(hoverAt(source, root, context, 'RETURN', 'RETURN(B)', 0), 'Expected result type', 'FLOAT(55)');
    }
});

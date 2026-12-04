// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { LexerDiagnosticCode } from '../../lexer/lexerDiagnosticCode';
import { ParserDiagnosticCode } from '../../parser/parserDiagnosticCode';
import { PreprocDiagnosticCode } from '../../preproc/preprocDiagnosticCode';
import { Severity } from '../../core/severity';
import { ProblemTag } from '../../core/problemTag';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import { defaultSettings } from '../../settings/pearlSettings';
import { decodeAnalysisResult, encodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { Validator } from '../validator';
import { SemanticDiagnosticCode, SemanticDiagnosticSeverity } from '../../semantic/semanticDiagnostic';

const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///test/Main.P';
const header = 'P=MPC603; SC=2000;\nMODULE M; PROBLEM;\n';
const footer = '\nMODEND;';

/** Assert English presentation and existing diagnostic anchors after transport. */
async function analyze(text: string) {
    const result = await new Validator(logger).analyze(
        { uri, getText: () => text } as Parameters<Validator['analyze']>[0],
        defaultSettings, { resolveInclude() { return null; } });
    const encoded = encodeAnalysisResult(result);
    const decoded = decodeAnalysisResult(structuredClone(encoded));
    assert.deepEqual(encodeAnalysisResult(decoded), encoded);
    const knownCodes = new Set<string>([
        ...Object.values(LexerDiagnosticCode), ...Object.values(ParserDiagnosticCode),
        ...Object.values(PreprocDiagnosticCode), ...Object.values(SemanticDiagnosticCode)
    ]);
    for (const problem of decoded.problems) {
        assert.ok(problem.code && knownCodes.has(problem.code), `Missing or unknown code: ${problem.message}`);
    }
    // Check the complete semantic contribution, not just selected categories.
    // The validator must preserve the code, severity, physical anchor and tags
    // both locally and after the worker transport round trip.
    for (const analysis of [result, decoded]) {
        const semantic = analysis.rootAnalysis.semanticContext;
        assert.ok(semantic);
        const signature = (location: Parameters<typeof mapToOriginalLocation>[0]) => {
            const physical = mapToOriginalLocation(location);
            return [physical.source.uri, physical.span.start, physical.span.end];
        };
        assert.deepEqual([...analysis.problems]
            .filter(p => p.code?.startsWith('semantic.'))
            .map(p => [p.code, p.severity, p.message, signature(p.location), p.tags]),
            semantic.diagnostics.map(d => [d.code,
                d.severity === SemanticDiagnosticSeverity.Error ? Severity.Error : Severity.Warning,
                d.message, signature(d.location), d.tags]));
    }
    return [...decoded.problems].map(problem => {
        const location = mapToOriginalLocation(problem.location);
        assert.equal(location.source.uri, uri);
        return {
            severity: problem.severity,
            code: problem.code,
            message: problem.message,
            text: location.source.getText(location.span),
            start: location.span.start,
            end: location.span.end,
            tags: problem.tags,
            includeOccurrenceId: problem.includeOccurrenceId,
            relatedLocations: problem.relatedLocations
        };
    });
}

function expected(message: string, text: string, start: number, severity: Severity = Severity.Error, code?: string) {
    return { severity, code, message, text, start, end: start + text.length,
        tags: undefined, includeOccurrenceId: undefined, relatedLocations: undefined };
}

test('external and internal include errors use parallel wording without changing directive spelling or anchors', async () => {
    const text = '#include "Missing.Ext"\n' + header + '#INCLUDE Missing.Int;' + footer;
    assert.deepEqual(await analyze(text), [
        expected("#include file 'Missing.Ext' not found.", '"', text.indexOf('"'), Severity.Error, PreprocDiagnosticCode.IncludeFileNotFound),
        expected("#INCLUDE file 'Missing.Int' not found.", 'Missing.Int', text.indexOf('Missing.Int'), Severity.Error, PreprocDiagnosticCode.CompilerIncludeFileNotFound)
    ]);
});

test('malformed preprocessing directives retain their precise source ranges', async () => {
    const text = '#define\n#bogus\n' + header + '#INCLUDE "quoted.inc";\n#INCLUDE A SETLINE=-1;' + footer;
    assert.deepEqual(await analyze(text), [
        expected('Expected a macro name after #define.', '\n', text.indexOf('\n'), Severity.Error, PreprocDiagnosticCode.ExpectedMacroName),
        expected("Unknown preprocessor directive '#bogus'.", '#bogus', text.indexOf('#bogus'), Severity.Error, PreprocDiagnosticCode.UnknownDirective),
        expected('Expected an unquoted file path after #INCLUDE.', '#INCLUDE', text.indexOf('#INCLUDE'), Severity.Error, ParserDiagnosticCode.ExpectedCompilerIncludePath),
        expected('Expected a non-negative integer after SETLINE.', '#INCLUDE', text.lastIndexOf('#INCLUDE'), Severity.Error, ParserDiagnosticCode.ExpectedSetlineInteger)
    ]);
});

test('module and SYSTEM parser diagnostics preserve constraints and token locations', async () => {
    const controls = 'MODE=;\nP=;\nSC=;\nMODULE M; PROBLEM; MODEND;';
    assert.deepEqual(await analyze(controls), [
        expected('Expected a compiler mode.', ';', controls.indexOf(';'), Severity.Error, ParserDiagnosticCode.ExpectedIdentifier),
        expected('Expected a processor designation after P=.', ';', controls.indexOf(';', controls.indexOf('P=')), Severity.Error, ParserDiagnosticCode.ExpectedProcessorDesignation),
        expected('Expected a hexadecimal number (e.g., $6500 or 6500).', ';', controls.indexOf(';', controls.indexOf('SC=')), Severity.Error, ParserDiagnosticCode.ExpectedHexNumber)
    ]);
    const setLine = 'SETLINE=1,;\n' + header + footer;
    assert.deepEqual((await analyze(setLine)).filter(p => p.message.startsWith('Expected')), [
        expected("Expected a module ID after ','.", ';', setLine.indexOf(';'), Severity.Error, ParserDiagnosticCode.ExpectedIntegerLiteral)
    ]);
    const system = 'P=MPC603; SC=2000; MODULE M; SYSTEM; X: EV(); Y: EV(123456789); Z: BU(123,9) ->; PROBLEM; MODEND;';
    assert.deepEqual(await analyze(system), [
        expected('Expected a hexadecimal number.', ')', system.indexOf(')'), Severity.Error, ParserDiagnosticCode.ExpectedHexNumber),
        expected('Event mask must consist of 1 to 8 hexadecimal digits.', '123456789', system.indexOf('123456789'), Severity.Error, ParserDiagnosticCode.InvalidHexDigitSequenceLength),
        expected('BU access code must be in the range 0 to 8.', '9', system.indexOf(',9') + 1, Severity.Error, ParserDiagnosticCode.IntegerOutOfRange)
    ]);
});

test('lexer and macro diagnostics keep their original severity', async () => {
    const numeric = header + 'DCL F FLOAT INIT(1E+);' + footer;
    assert.deepEqual((await analyze(numeric)).filter(p => p.severity === Severity.Error), [
        expected('Expected exponent digits.', 'E+', numeric.indexOf('E+'), Severity.Error, LexerDiagnosticCode.ExpectedExponentDigits)
    ]);
    const macros = '#define A "1"\n#define A "2"\n' + header + 'DCL X FIXED INIT(A);' + footer;
    assert.deepEqual((await analyze(macros)).filter(p => p.code === PreprocDiagnosticCode.MacroRedefined), [
        expected("Macro 'A' has been redefined.", 'A', macros.indexOf('A', macros.indexOf('\n')), Severity.Warning, PreprocDiagnosticCode.MacroRedefined)
    ]);
});

test('PROBLEM declarations use the shared type and parameter terminology', async () => {
    const types = header + 'TYPE T REF; DCL X INV;' + footer;
    assert.deepEqual((await analyze(types)).filter(p => p.severity === Severity.Error), [
        expected('Expected a referenced type after REF.', ';', types.indexOf(';', types.indexOf('REF')), Severity.Error, ParserDiagnosticCode.ExpectedReferencedType),
        expected('Expected a type definition.', ';', types.indexOf(';', types.indexOf('REF')), Severity.Error, ParserDiagnosticCode.ExpectedTypeDefinition),
        expected('Expected a data type after INV.', ';', types.indexOf(';', types.indexOf('INV')), Severity.Error, ParserDiagnosticCode.ExpectedDataType)
    ]);
    const proc = header + 'F: PROC(A) RETURNS(); END;' + footer;
    assert.deepEqual((await analyze(proc)).filter(p => p.severity === Severity.Error), [
        expected('Expected a parameter type.', ')', proc.indexOf(')', proc.indexOf('PROC')), Severity.Error, ParserDiagnosticCode.ExpectedParameterType),
        expected('Expected a procedure result type.', ')', proc.indexOf(')', proc.indexOf('RETURNS')), Severity.Error, ParserDiagnosticCode.ExpectedProcedureResultType)
    ]);
    const dation = header + 'SPC D DATION ;' + footer;
    assert.deepEqual(await analyze(dation), [
        expected('Expected IN, OUT, or INOUT after DATION.', ';', dation.indexOf(';', dation.indexOf('DATION')), Severity.Error, ParserDiagnosticCode.ExpectedKeyword),
        expected('Expected a DATION class (ALPHIC, BASIC, or ALL).', ';', dation.indexOf(';', dation.indexOf('DATION')), Severity.Error, ParserDiagnosticCode.ExpectedKeyword)
    ]);
});

test('initial value restrictions and surplus semicolons retain their source anchors and severity', async () => {
    const init = header + 'DCL F FLOAT INIT(+1.0); DCL D DURATION INIT(+2 SEC);' + footer;
    const message = "A leading '+' is not allowed in FLOAT or DURATION initial values.";
    assert.deepEqual((await analyze(init)).filter(p => p.severity === Severity.Error), [
        expected(message, '+', init.indexOf('+'), Severity.Error, ParserDiagnosticCode.InvalidInitialValueSign),
        expected(message, '+', init.lastIndexOf('+'), Severity.Error, ParserDiagnosticCode.InvalidInitialValueSign)
    ]);
    const body = header + 'F: PROC; ; DCL X FIXED; END;' + footer;
    assert.deepEqual((await analyze(body)).filter(p => p.code === ParserDiagnosticCode.SuperfluousSemicolon), [
        expected('Superfluous semicolon before the statements.', ';', body.indexOf('; DCL'), Severity.Warning, ParserDiagnosticCode.SuperfluousSemicolon)
    ]);
});

test('expression errors and RETURN hints retain their precise positions', async () => {
    const comparison = header + 'F: PROC; IF 1 = 2 THEN FIN; END;' + footer;
    assert.deepEqual((await analyze(comparison)).filter(p => p.severity === Severity.Error), [
        expected("Operator '=' is not allowed in an expression. Use '==' for comparisons.", '=', comparison.indexOf('=', comparison.indexOf('IF 1')), Severity.Error, ParserDiagnosticCode.InvalidExpressionOperator)
    ]);
    const expression = header + 'F: PROC; DCL X FIXED; X = 1 + ; END;' + footer;
    assert.deepEqual((await analyze(expression)).filter(p => p.severity === Severity.Error), [
        expected("Expected an expression after '+'.", ';', expression.indexOf(';', expression.indexOf('+')), Severity.Error, ParserDiagnosticCode.ExpectedExpression)
    ]);
    const ret = header + 'F: PROC RETURNS(FIXED); RETURN 1; END;' + footer;
    assert.deepEqual((await analyze(ret)).filter(p => p.severity === Severity.Error), [
        expected("Expected '(' before the RETURN expression. Use 'RETURN(<expression>);'.", '1', ret.indexOf('1;', ret.indexOf('RETURN 1')), Severity.Error, ParserDiagnosticCode.ExpectedOpeningParenthesis)
    ]);
});

test('RTOS-UH I/O syntax restrictions retain their distinct diagnostic anchors', async () => {
    const io = header + 'F: PROC; DCL X FIXED; READ X FROM X BY X(1); OPEN X BY RST(X); TAKE X FROM X BY S(X); END;' + footer;
    assert.deepEqual((await analyze(io)).filter(p => p.message.startsWith('RTOS-UH ')), [
        expected('RTOS-UH READ and WRITE require S(...) in the BY clause, with a FIXED(31) variable as its argument.', 'X', io.indexOf('X(1)'), Severity.Error, ParserDiagnosticCode.InvalidBinaryTransferFormat),
        expected('RTOS-UH OPEN and CLOSE do not support RST(...).', 'RST', io.indexOf('RST'), Severity.Error, ParserDiagnosticCode.DationControlRstNotSupported),
        expected('RTOS-UH TAKE and SEND do not support BY options.', 'BY', io.lastIndexOf('BY'), Severity.Error, ParserDiagnosticCode.BasicTransferByNotSupported)
    ]);
});

test('assignment and RETURN mismatches report expected and actual types at existing anchors', async () => {
    const text = header + 'F: PROC(A FIXED(31)) RETURNS(FIXED(15)); DCL X FIXED(15); X=A; RETURN(A); END; G: PROC RETURNS(FIXED); RETURN(NIL); END;' + footer;
    assert.deepEqual((await analyze(text)).filter(p => p.severity === Severity.Error), [
        expected('Assignment: expected FIXED(15), but got FIXED(31).', 'A', text.indexOf('X=A') + 2, Severity.Error, SemanticDiagnosticCode.InvalidAssignmentValueType),
        expected('RETURN: expected FIXED(15), but got FIXED(31).', 'RETURN', text.indexOf('RETURN(A)'), Severity.Error, SemanticDiagnosticCode.InvalidReturnType),
        expected('RETURN: expected FIXED, but got NIL.', 'NIL', text.indexOf('NIL'), Severity.Error, SemanticDiagnosticCode.InvalidReturnType)
    ]);
});

test('CALL, built-in IDENT arguments and variadic arity use English signature terminology', async () => {
    const text = header + 'F: PROC(A FIXED(15)); END; G: PROC; CALL F(1.0); CALL F(); CALL GETPIX(1,2,3); CALL READ(); END;' + footer;
    assert.deepEqual((await analyze(text)).filter(p => p.severity === Severity.Error), [
        expected("Argument 1 ('A') of 'F': expected FIXED(15), but got FLOAT(23).", '1.0', text.indexOf('1.0'), Severity.Error, SemanticDiagnosticCode.InvalidCallArgumentType),
        expected("Call to 'F': expected 1 argument, but got 0.", 'F', text.indexOf('F()'), Severity.Error, SemanticDiagnosticCode.InvalidCallArity),
        expected("Argument 3 ('Color') of 'GETPIX': expected an identifiable object (IDENT).", '3', text.indexOf('3)', text.indexOf('GETPIX')), Severity.Error, SemanticDiagnosticCode.InvalidIdentificationArgument),
        expected("Built-in 'READ': expected 2 or more arguments, but got 0.", 'READ', text.indexOf('READ()'), Severity.Error, SemanticDiagnosticCode.InvalidCallArity)
    ]);
});

test('array diagnostics retain rank, index bounds and precise token anchors', async () => {
    const text = header + 'DCL A(2:4) FIXED; F: PROC; DCL X FIXED; X=A(1); X=A(2,3); X=A(1.0); END;' + footer;
    assert.deepEqual((await analyze(text)).filter(p => p.severity === Severity.Error), [
        expected("Constant index 1 for array 'A', dimension 1 is outside the bounds 2:4.", '1', text.indexOf('A(1)') + 2, Severity.Error, SemanticDiagnosticCode.ConstantIndexOutOfBounds),
        expected("Array 'A': expected 1 index, but got 2.", 'A', text.indexOf('A(2,3)'), Severity.Error, SemanticDiagnosticCode.InvalidArrayIndexCount),
        expected("Array indices for 'A' must have type FIXED.", 'A', text.indexOf('A(1.0)'), Severity.Error, SemanticDiagnosticCode.InvalidArrayIndexType)
    ]);
});

test('NIL and character truncation retain their warning severity and risk explanations', async () => {
    const text = header + 'DCL A CHAR(3); DCL B CHAR(8); P: PROC(C FIXED IDENT); END; F: PROC; A=B; CALL P(NIL); END;' + footer;
    assert.deepEqual((await analyze(text)).filter(p => p.severity === Severity.Warning && (p.message.startsWith('Assignment:') || p.message.startsWith('Argument '))), [
        expected('Assignment: CHAR(8) is truncated to CHAR(3). Characters may be lost.', 'B', text.indexOf('A=B') + 2, Severity.Warning, SemanticDiagnosticCode.PossibleCharacterTruncation),
        expected("Argument 1 of 'P': NIL is passed to an IDENT parameter; access in the procedure body may dereference address 0.", 'NIL', text.indexOf('NIL'), Severity.Warning, SemanticDiagnosticCode.NilIdentificationArgument)
    ]);
});


test('unused and one-sided access warnings retain codes, anchors and tags', async () => {
    const text = header + 'DCL Unused FIXED; F: PROC; DCL OnlyRead FIXED; DCL OnlyWritten FIXED; OnlyWritten=OnlyRead; END;' + footer;
    const warning = (message: string, name: string) => expected(message, name, text.indexOf(name), Severity.Warning);
    assert.deepEqual(await analyze(text), [
        { ...warning("Symbol 'Unused' is unused.", 'Unused'), code: 'semantic.unused-symbol', tags: [ProblemTag.Unnecessary] },
        { ...expected("Symbol 'F' is unused.", 'F', text.indexOf('F: PROC'), Severity.Warning), code: 'semantic.unused-symbol', tags: [ProblemTag.Unnecessary] },
        { ...warning("Variable 'OnlyRead' is read but never written.", 'OnlyRead'), code: SemanticDiagnosticCode.ReadButNeverWritten },
        { ...warning("Variable 'OnlyWritten' is written but never read.", 'OnlyWritten'), code: SemanticDiagnosticCode.WrittenButNeverRead, tags: [ProblemTag.Unnecessary] }
    ]);
});

test('tasking diagnostics preserve operand anchors and the priority range', async () => {
    const text = header + 'DCL X FIXED; Worker: TASK; END; Runner: TASK MAIN; ACTIVATE X; AFTER X ACTIVATE Worker; AFTER -1 SEC ACTIVATE Worker; ACTIVATE Worker PRIO 0; END;' + footer;
    assert.deepEqual((await analyze(text)).filter(p => p.severity === Severity.Error), [
        expected('ACTIVATE requires a TASK name or REF TASK.', 'X', text.indexOf('ACTIVATE X') + 'ACTIVATE '.length, Severity.Error, SemanticDiagnosticCode.InvalidTaskingTarget),
        expected('AFTER requires a DURATION expression.', 'X', text.indexOf('AFTER X') + 'AFTER '.length, Severity.Error, SemanticDiagnosticCode.InvalidTaskingTimeType),
        expected('AFTER requires a non-negative DURATION (greater than or equal to zero).', '-', text.indexOf('-1 SEC'), Severity.Error, SemanticDiagnosticCode.NegativeTaskingDuration),
        expected('Task priority 0 is outside the valid range 1 to 32767.', '0', text.indexOf('PRIO 0') + 'PRIO '.length, Severity.Error, SemanticDiagnosticCode.InvalidTaskPriority)
    ]);
});

test('I/O diagnostics use consistent DATION, CHAR and writable object terminology', async () => {
    const text = header + 'DCL X FIXED; DCL Y INV FIXED INIT(0); F: PROC; TAKE X FROM X; READ X FROM X; GET Y FROM X; CONVERT X TO X BY F(2); OPEN X BY IDF(X),NEW,OLD; END;' + footer;
    assert.deepEqual((await analyze(text)).filter(p => p.severity === Severity.Error), [
        expected('TAKE requires a BASIC DATION (or a REF DATION).', 'X', text.indexOf('TAKE X FROM X') + 'TAKE X FROM '.length, Severity.Error, SemanticDiagnosticCode.InvalidBasicTransferDation),
        expected('READ requires a DATION or REF DATION.', 'X', text.indexOf('READ X FROM X') + 'READ X FROM '.length, Severity.Error, SemanticDiagnosticCode.InvalidBinaryTransferDation),
        expected('GET requires writable data objects.', 'Y', text.indexOf('GET Y') + 'GET '.length, Severity.Error, SemanticDiagnosticCode.InvalidFormattedIoData),
        expected('GET requires an ALPHIC DATION.', 'X', text.indexOf('GET Y FROM X') + 'GET Y FROM '.length, Severity.Error, SemanticDiagnosticCode.InvalidFormattedIoDation),
        expected('CONVERT requires a CHAR expression or variable.', 'X', text.indexOf('CONVERT X TO X') + 'CONVERT X TO '.length, Severity.Error, SemanticDiagnosticCode.InvalidFormattedIoTarget),
        expected('OPEN requires a DATION or REF DATION.', 'X', text.indexOf('OPEN X') + 'OPEN '.length, Severity.Error, SemanticDiagnosticCode.InvalidDationControlTarget),
        expected('IDF(...) requires a CHAR expression.', 'X', text.indexOf('IDF(X)') + 'IDF('.length, Severity.Error, SemanticDiagnosticCode.InvalidDationControlIdf),
        expected('NEW, OLD, and ANY are mutually exclusive.', 'OLD', text.indexOf('OLD'), Severity.Error, SemanticDiagnosticCode.ConflictingDationControlOptions)
    ]);
});

test('synchronization diagnostics retain the PRESET count and negative value', async () => {
    const text = header + 'DCL S(2) SEMA PRESET(1,2); DCL T SEMA PRESET(-1); DCL (U,V) SEMA PRESET(1);' + footer;
    const first = text.indexOf('PRESET');
    const second = text.indexOf('PRESET', first + 1);
    const third = text.indexOf('PRESET', second + 1);
    assert.deepEqual((await analyze(text)).filter(p => p.severity === Severity.Error), [
        expected('RTOS-UH does not support PRESET for SEMA arrays. PRESET is only allowed for individual SEMA variables.', 'PRESET', first, Severity.Error, SemanticDiagnosticCode.UnsupportedSemaArrayPreset),
        expected('SEMA PRESET values must be non-negative (got -1).', 'PRESET', second, Severity.Error, SemanticDiagnosticCode.InvalidSemaPresetValue),
        expected('PRESET for the declared SEMA variables: expected 2 values, but got 1.', 'PRESET', third, Severity.Error, SemanticDiagnosticCode.SemaPresetElementCount)
    ]);
});

test('unused macro and both inactivity hints use English without changing codes, tags or anchors', async () => {
    const text = '#define UNUSED\n#ifdef MISSING\nDCL ExternalDead FIXED;\n#endif\n'
        + header + '#IF 0;\nDCL InternalDead FIXED;\n#FIN;' + footer;
    const diagnostics = await analyze(text);
    const unused = diagnostics.filter(p => p.code === 'preproc.unused-macro');
    assert.deepEqual(unused, [{
        ...expected("Macro 'UNUSED' is unused.", 'UNUSED', text.indexOf('UNUSED'), Severity.Warning),
        code: 'preproc.unused-macro', tags: [ProblemTag.Unnecessary]
    }]);
    const hints = diagnostics.filter(p => p.severity === Severity.Hint);
    assert.deepEqual(hints.map(p => p.message), [
        'Inactive code (preprocessor).', 'Inactive code (compiler).'
    ]);
    assert.deepEqual(hints.map(p => p.text.trim()), ['DCL ExternalDead FIXED;', 'DCL InternalDead FIXED;']);
    assert.deepEqual(hints.map(hint => hint.code), [
        PreprocDiagnosticCode.InactiveCode, PreprocDiagnosticCode.InactiveCompilerCode
    ]);
    for (const hint of hints) {
        assert.deepEqual(hint.tags, [ProblemTag.Unnecessary]);
        assert.equal(hint.includeOccurrenceId, undefined);
        assert.equal(hint.relatedLocations, undefined);
        assert.equal(text.slice(hint.start, hint.end), hint.text);
    }
});

test('type mismatches distinguish complete procedure signatures and use hover type notation', async () => {
    const text = header + 'DCL R REF PROC(FIXED) RETURNS(FIXED); DCL S REF PROC(FLOAT) RETURNS(FLOAT); '
        + 'DCL D DUR; DCL X FIXED; DCL A(2) FIXED; DCL B(3) FIXED; '
        + 'F: PROC; R=S; D=X; X=D; A=B; END;' + footer;
    assert.deepEqual((await analyze(text)).filter(p => p.severity === Severity.Error), [
        expected('Assignment: expected REF PROC(FIXED) RETURNS(FIXED), but got REF PROC(FLOAT) RETURNS(FLOAT).', 'S', text.indexOf('R=S') + 2, Severity.Error, SemanticDiagnosticCode.InvalidAssignmentValueType),
        expected('Assignment: expected DUR, but got FIXED.', 'X', text.indexOf('D=X') + 2, Severity.Error, SemanticDiagnosticCode.InvalidAssignmentValueType),
        expected('Assignment: expected FIXED, but got DUR.', 'D', text.indexOf('X=D') + 2, Severity.Error, SemanticDiagnosticCode.InvalidAssignmentValueType),
        expected('Assignment: expected ARRAY(2) OF FIXED, but got ARRAY(3) OF FIXED.', 'B', text.indexOf('A=B') + 2, Severity.Error, SemanticDiagnosticCode.InvalidAssignmentValueType)
    ]);
});

test('English diagnostics preserve user identifiers and related source information after transport', async () => {
    const text = header + 'DCL Wert FIXED; DCL Wert FLOAT; '
        + 'F: PROC; DCL I FIXED; CASE I ALT (1:3) RETURN; ALT (3:5) RETURN; FIN; END;' + footer;
    const result = await new Validator(logger).analyze(
        { uri, getText: () => text } as Parameters<Validator['analyze']>[0],
        defaultSettings, { resolveInclude() { return null; } });
    const encoded = encodeAnalysisResult(result);
    const decoded = decodeAnalysisResult(structuredClone(encoded));
    assert.deepEqual(encodeAnalysisResult(decoded), encoded);
    const semantic = decoded.rootAnalysis.semanticContext;
    assert.ok(semantic);
    const duplicate = semantic.diagnostics.find(d => d.code === 'semantic.duplicate-declaration');
    assert.ok(duplicate);
    assert.equal(duplicate.message, "Identifier 'Wert' is already declared in this scope.");
    assert.equal(mapToOriginalLocation(duplicate.location).span.start, text.lastIndexOf('Wert'));
    assert.equal(duplicate.relatedLocations?.length, 1);
    assert.equal(duplicate.relatedLocations[0]?.message, 'First declaration is here.');
    assert.equal(mapToOriginalLocation(duplicate.relatedLocations[0]!.location).span.start, text.indexOf('Wert'));
    const duplicateProblem = [...decoded.problems].find(p => p.code === SemanticDiagnosticCode.DuplicateDeclaration);
    assert.ok(duplicateProblem);
    assert.equal(duplicateProblem.message, duplicate.message);
    // Related-location publication is unchanged in this package.
    assert.equal(duplicateProblem.relatedLocations, undefined);
    const overlap = [...decoded.problems].find(p => p.code === 'semantic.overlapping-case-alternative');
    assert.ok(overlap);
    assert.equal(overlap.message, 'ALT range 3:5 overlaps another ALT alternative.');
    assert.equal(overlap.relatedLocations?.length, 1);
    assert.equal(overlap.relatedLocations[0]?.message, 'This selection value is already covered here.');
    const previous = mapToOriginalLocation(overlap.relatedLocations[0]!.location);
    assert.equal(previous.source.uri, uri);
    assert.equal(previous.span.start, text.indexOf('1:3'));
});


test('diagnostic code catalog has unique stable public identities', () => {
    const groups = [
        ['lexer', Object.values(LexerDiagnosticCode)],
        ['parser', Object.values(ParserDiagnosticCode)],
        ['preproc', Object.values(PreprocDiagnosticCode)],
        ['semantic', Object.values(SemanticDiagnosticCode)]
    ] as const;
    const all = new Set<string>();
    for (const [prefix, codes] of groups) {
        for (const code of codes) {
            assert.ok(code.startsWith(prefix + '.'));
            assert.match(code, /^[a-z]+\.[a-z0-9]+(?:-[a-z0-9]+)*$/);
            assert.ok(!all.has(code), `Duplicate diagnostic code: ${code}`);
            all.add(code);
        }
    }
    assert.equal(ParserDiagnosticCode.SuperfluousSemicolon, 'parser.superfluous-semicolon');
    assert.equal(PreprocDiagnosticCode.MacroRedefined, 'preproc.macro-redefined');
    assert.equal(PreprocDiagnosticCode.MacroNotDefined, 'preproc.macro-not-defined');
    assert.equal(PreprocDiagnosticCode.UnusedMacro, 'preproc.unused-macro');
    assert.equal(PreprocDiagnosticCode.InactiveCode, 'preproc.inactive-code');
    assert.equal(PreprocDiagnosticCode.InactiveCompilerCode, 'preproc.inactive-compiler-code');
});

test('macro undef and recursive expansion retain distinct codes through transport', async () => {
    const text = '#undef Missing\n#define A "B"\n#define B "A"\n'
        + header + 'DCL X FIXED INIT(A);' + footer;
    const diagnostics = await analyze(text);
    assert.ok(diagnostics.some(p => p.code === PreprocDiagnosticCode.MacroNotDefined
        && p.severity === Severity.Warning && p.text === 'Missing'));
    assert.ok(diagnostics.some(p => p.code === PreprocDiagnosticCode.RecursiveMacroExpansion
        && p.severity === Severity.Error && p.text === 'A'));
});

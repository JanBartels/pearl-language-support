// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemCollection } from '../../core/problemCollection';
import { ProblemTag } from '../../core/problemTag';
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
import { SymbolReferenceCollector } from '../symbolReferenceCollector';
import { SymbolReferenceResolver } from '../symbolReferenceResolver';
import { UnusedSymbolAnalyzer } from '../unusedSymbolAnalyzer';
import { SymbolAccessKind } from '../symbolUsageIndex';
import { SymbolKind } from '../symbolKind';
import { CompilerControlAnalyzer } from '../compilerControlAnalyzer';
import { encodeSemanticGraph, decodeSemanticGraph } from '../../utility/transport/semanticGraphTransport';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { collectBlockComments } from '../../validation/analysis';

const logger: Logger = { info() {}, warn() {}, error() {} };

function analyze(body: string) {
    const source = new FileSource('file:///unused.pearl',
        `P=MPC603; SC=2000; MODULE M; PROBLEM; ${body} MODEND;`);
    const problems = new ProblemCollection();
    const context = new PreprocessorContext(
        {} as DocumentRegistry, new MacroTable(), new ConditionalStack(),
        new PreprocessorConditionalBlockStack()
    );
    const tokens = new Lexer(source, problems, logger).tokenize();
    const stream = Preprocessor.create(tokens, source, context, problems, [],
        new PreprocessorConditionalBlockCollection(), logger);
    const ast = new Parser(stream, problems, logger).parse();
    const references = new SymbolReferenceCollector().collect(ast);
    const semantic = new SemanticAnalyzer().analyze(ast);
    const resolutions = new SymbolReferenceResolver().resolve(references, semantic);
    const controls = new CompilerControlAnalyzer().analyzeWithEntryPoints(
        ast, collectBlockComments(tokens), semantic
    );
    const result = new UnusedSymbolAnalyzer().analyze(semantic, resolutions, controls.gProcedures);
    return { ast, source, syntax: problems.toArray().map(p => p.message), semantic, result,
        enriched: semantic.withSymbolUsages(result.usages, result.diagnostics) };
}

function unused(body: string): string[] {
    const result = analyze(body);
    assert.deepEqual(result.syntax, []);
    return result.result.diagnostics
        .filter(d => d.code === SemanticDiagnosticCode.UnusedSymbol).map(d => {
        assert.equal(d.code, SemanticDiagnosticCode.UnusedSymbol);
        assert.equal(d.severity, SemanticDiagnosticSeverity.Warning);
        return d.message.match(/'([^']+)'/)?.[1] ?? '';
    });
}

test('detects unused local and module variables; a write is still a use', () => {
    assert.deepEqual(unused(`
        DCL ModuleUnused FIXED;
        Main: TASK;
            DCL LocalUnused FIXED;
            DCL Written FIXED;
            Written := 5;
        END;`), ['ModuleUnused', 'LocalUnused']);
});

test('GLOBAL data, procedures and tasks are assumed used across modules', () => {
    assert.deepEqual(unused(`
        DCL Shared FIXED GLOBAL;
        Remote: PROC GLOBAL; END;
        RemoteTask: TASK GLOBAL; END;
        DCL Local FIXED;
        LocalProc: PROC; END;
        LocalTask: TASK; END;`), ['Local', 'LocalProc']);
});

test('TASK MAIN is implicitly used without an ACTIVATE reference', () => {
    const result = analyze(`Startup: TASK MAIN; END; Ordinary: TASK; END;`);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.result.diagnostics.map(d => d.message), []);
    const ordinary = result.enriched.symbolUsages.all.find(u => u.declaration.value === 'Ordinary')!;
    assert.equal(ordinary.externallyVisible, true);
    assert.equal(ordinary.unused, false);
    const startup = result.enriched.symbolUsages.all.find(u => u.declaration.value === 'Startup')!;
    assert.equal(startup.implicitlyUsed, true);
    assert.equal(startup.externallyVisible, true);
    assert.equal(startup.unused, false);
});

test('TASK MAIN remains implicitly used when preceded by a local SPC', () => {
    const result = analyze(`SPC Startup TASK; Startup: TASK MAIN; END;`);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.result.diagnostics, []);
    const usages = result.result.usages.all.filter(u => u.declaration.value === 'Startup');
    assert.equal(usages.length, 1);
    assert.equal(usages[0].implicitlyUsed, true);
    assert.equal(usages[0].unused, false);
});

test('all TASKs and TASK specifications are potentially used externally', () => {
    const result = analyze(`Ordinary: TASK; END; SPC Remote TASK GLOBAL; SPC Local TASK; Local: TASK; END;`);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.result.diagnostics, []);
    for (const name of ['Ordinary', 'Remote', 'Local']) {
        const usage = result.result.usages.all.find(u => u.declaration.value === name)!;
        assert.equal(usage.unused, false);
        assert.equal(usage.externallyVisible, true);
    }
});

test('external GLOBAL specifications are never diagnosed as unused', () => {
    assert.deepEqual(unused(`
        SPC External FIXED GLOBAL;
        SPC ExternalProc PROC GLOBAL;
        SPC ExternalTask TASK GLOBAL;
        Main: PROC; END;`), ['Main']);
});

test('a compiler +G procedure is an external entry without PEARL GLOBAL', () => {
    const result = analyze(`
        Entry: PROC /*+G*/; END;
        Unused: PROC; END;
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.result.diagnostics.map(d => d.message),
        ["Symbol 'Unused' is unused."]);
    const entry = result.result.usages.all.find(u => u.declaration.value === 'Entry')!;
    assert.equal(entry.externallyVisible, true);
    assert.equal(entry.unused, false);
    assert.equal(entry.symbol.kind, SymbolKind.Procedure);
    assert.equal('global' in entry.symbol && entry.symbol.global !== undefined, false);
});

test('a +G PROC with a preceding local SPC is still one externally used symbol', () => {
    const result = analyze(`
        SPC Entry PROC;
        Entry: PROC /*+G*/; END;
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.result.diagnostics, []);
    const entries = result.result.usages.all.filter(u => u.declaration.value === 'Entry');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].externallyVisible, true);
    assert.equal(entries[0].unused, false);
});

test('a misplaced +G comment does not mark an unrelated PROC as an external entry', () => {
    assert.deepEqual(unused(`
        /*+G*/
        Local: PROC; END;
    `), ['Local']);
});

test('real references mark types, procedures, task targets and labels as used', () => {
    assert.deepEqual(unused(`
        TYPE Used FIXED;
        TYPE Unused FIXED;
        DCL X Used;
        Helper: PROC; END;
        Worker: TASK; END;
        Main: PROC;
            DCL Local FIXED;
            Local := X;
            CALL Helper;
            ACTIVATE Worker;
            GOTO Done;
            Done: ;
        END;`), ['Unused', 'Main']);
});

test('FORMAT declarations count R(...) references as uses', () => {
    assert.deepEqual(unused(`
        SPC Disk DATION INOUT ALPHIC GLOBAL;
        Startup: TASK MAIN;
            DCL V FIXED;
            InUse: FORMAT (F(4));
            UnusedFormat: FORMAT (F(5));
            PUT V TO Disk BY R(InUse);
        END;`), ['UnusedFormat']);
});

test('local SPC/PROC declaration sites are counted as one definition, not as uses', () => {
    const result = analyze(`SPC Helper PROC; Helper: PROC; END;`);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.result.diagnostics.map(d => d.message),
        ["Symbol 'Helper' is unused."]);
    assert.equal(result.result.usages.all.filter(u => u.declaration.value === 'Helper').length, 1);
});

test('a referenced local SPC/PROC and shadowed parameters resolve independently', () => {
    assert.deepEqual(unused(`
        SPC Helper PROC;
        Helper: PROC; END;
        Main: PROC(X FIXED, Y FIXED);
            DCL Z FIXED;
            Z := X;
            CALL Helper;
        END;`), ['Main', 'Y']);
});

test('labels without GOTO are unused, FOR controls and STRUCT components are not diagnosed', () => {
    assert.deepEqual(unused(`
        TYPE Item STRUCT[Value FIXED];
        Main: PROC;
            FOR Index FROM 1 TO 5 REPEAT END;
            Unreachable: ;
        END;`), ['Item', 'Main', 'Unreachable']);
});

test('duplicate declarations do not trigger a cascading unused warning at the error site', () => {
    const result = analyze('TYPE A FIXED; TYPE A FLOAT;');
    assert.ok(result.semantic.diagnostics.some(d => d.code === SemanticDiagnosticCode.DuplicateType));
    assert.deepEqual(result.result.diagnostics.map(d => d.location.span.start),
        [result.enriched.symbolUsages.all.find(u => u.symbol.name.value === 'A')!.declaration.location!.span.start]);
});

test('the usage index survives additional diagnostics and distinguishes mapped SourceValues', () => {
    const result = analyze('DCL A FIXED; DCL B FIXED; Main: PROC; A := 1; END;');
    const usages = result.enriched.symbolUsages;
    assert.ok(usages.all.some(u => u.declaration.value === 'A' && !u.unused && u.references.length === 1));
    assert.ok(usages.all.some(u => u.declaration.value === 'B' && u.unused));
    assert.equal(result.enriched.withAdditionalDiagnostics([]).symbolUsages, usages);
    const warning = result.result.diagnostics[0];
    assert.ok(result.enriched.diagnostics.includes(warning));
});

test('Validator publishes unused warnings and the reusable usage index', async () => {
    const { Validator } = await import('../../validation/validator');
    const validator = new Validator(
        {} as ConstructorParameters<typeof Validator>[0],
        { get: () => undefined } as unknown as DocumentRegistry,
        logger
    );
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
        DCL Used FIXED, Unused FIXED, Exported FIXED GLOBAL;
        Entry: PROC /*+G*/; END;
        Ordinary: TASK; END;
        Startup: TASK MAIN;
            Used := 1;
        END;
        MODEND;`;
    const document = {
        uri: 'file:///full-pipeline.P',
        version: 1,
        getText: () => text
    };
    const result = await validator.analyze(
        document as Parameters<InstanceType<typeof Validator>['analyze']>[0],
        { macros: {}, warnOnCharTruncation: true } as Parameters<InstanceType<typeof Validator>['analyze']>[1]
    );
    assert.deepEqual(result.problems.toArray().map(problem => problem.message),
        ["Variable 'Used' is written but never read.",
         "Symbol 'Unused' is unused."]);
    const usages = result.rootAnalysis.semanticContext!.symbolUsages.all;
    assert.equal(usages.find(usage => usage.declaration.value === 'Used')?.unused, false);
    assert.equal(usages.find(usage => usage.declaration.value === 'Unused')?.unused, true);
    assert.equal(usages.find(usage => usage.declaration.value === 'Exported')?.externallyVisible, true);
    assert.equal(usages.find(usage => usage.declaration.value === 'Startup')?.implicitlyUsed, true);
    assert.equal(usages.find(usage => usage.declaration.value === 'Startup')?.externallyVisible, true);
    assert.equal(usages.find(usage => usage.declaration.value === 'Ordinary')?.externallyVisible, true);
    const entry = usages.find(usage => usage.declaration.value === 'Entry')!;
    assert.equal(entry.externallyVisible, true);
    assert.equal(entry.unused, false);
});

function warningNames(body: string, code: SemanticDiagnosticCode): string[] {
    const result = analyze(body);
    assert.deepEqual(result.syntax, []);
    return result.result.diagnostics.filter(d => d.code === code)
        .map(d => d.message.match(/'([^']+)'/)?.[1] ?? '');
}

test('distinguishes a read from a write, including self-increment and array indices', () => {
    const result = analyze(`
        DCL OnlyWritten FIXED, OnlyRead FIXED, Both FIXED, Idx FIXED;
        DCL Values(10) FIXED;
        Startup: TASK MAIN;
            OnlyWritten := 10;
            Both := OnlyRead;
            Both := Both + 1;
            Values(Idx) := Both;
        END;`);
    assert.deepEqual(result.syntax, []);
    const byName = (name: string) => result.result.usages.all.find(u => u.declaration.value === name)!;
    assert.equal(byName('OnlyWritten').written, true);
    assert.equal(byName('OnlyWritten').read, false);
    assert.equal(byName('OnlyRead').read, true);
    assert.equal(byName('OnlyRead').written, false);
    assert.equal(byName('Both').read && byName('Both').written, true);
    assert.equal(byName('Idx').read, true);
    assert.equal(byName('Values').written, true);
    assert.deepEqual(result.result.diagnostics.filter(d =>
        d.code === SemanticDiagnosticCode.WrittenButNeverRead).map(d => d.message), [
            "Variable 'OnlyWritten' is written but never read.",
            "Variable 'Values' is written but never read."
        ]);
    assert.deepEqual(result.result.diagnostics.filter(d =>
        d.code === SemanticDiagnosticCode.ReadButNeverWritten).map(d => d.message), [
            "Variable 'OnlyRead' is read but never written.",
            "Variable 'Idx' is read but never written."
        ]);
    const writeRef = byName('OnlyWritten').references[0].identifier;
    assert.equal(result.result.usages.lookupAccess(writeRef)?.kind, SymbolAccessKind.Write);
    assert.equal(result.result.usages.lookupReference(writeRef), byName('OnlyWritten'));
});

test('INIT values prevent read-but-never-written, but not unused or write-only warnings', () => {
    assert.deepEqual(warningNames(`
        DCL Initialized FIXED INIT(5), UnusedInit FIXED INIT(10), Written FIXED INIT(1);
        Startup: TASK MAIN;
            DCL Receiver FIXED;
            Receiver := Initialized;
            Written := 2;
        END;`, SemanticDiagnosticCode.ReadButNeverWritten), []);
    assert.deepEqual(warningNames(`
        DCL Initialized FIXED INIT(5), UnusedInit FIXED INIT(10), Written FIXED INIT(1);
        Startup: TASK MAIN;
            DCL Receiver FIXED;
            Receiver := Initialized;
            Written := 2;
        END;`, SemanticDiagnosticCode.UnusedSymbol), ['UnusedInit']);
});

test('STRUCT INIT counts as initialization when a named structure component is read', () => {
    const result = analyze(`
        TYPE MyType STRUCT [ E FIXED ];
        DCL Value INV MyType INIT( ( 7 ) );
        MyTask: TASK;
            IF Value.E == 7 THEN
                ;
            FIN;
        END;
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    assert.deepEqual(result.result.diagnostics, []);
    const value = result.result.usages.all.find(usage => usage.declaration.value === 'Value')!;
    assert.equal(value.initialized, true);
    assert.equal(value.read, true);
    assert.equal(value.unused, false);
    // INIT is meaningful to usage analysis even without a scalar constant value.
    assert.equal('hasInitializationAttribute' in value.symbol
        && value.symbol.hasInitializationAttribute, true);
});

test('STRUCT without INIT remains a read-but-never-written candidate', () => {
    const result = analyze(`
        TYPE MyType STRUCT [ E FIXED ];
        DCL Value MyType;
        MyTask: TASK;
            IF Value.E == 7 THEN ; FIN;
        END;
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(warningNames(`
        TYPE MyType STRUCT [ E FIXED ];
        DCL Value MyType;
        MyTask: TASK;
            IF Value.E == 7 THEN ; FIN;
        END;
    `, SemanticDiagnosticCode.ReadButNeverWritten), ['Value']);
    assert.equal(result.result.usages.all.find(usage => usage.declaration.value === 'Value')?.initialized, false);
});

test('REF INIT of an invariant STRUCT is an address use, not an apparent unused symbol', () => {
    const result = analyze(`
        TYPE MyType STRUCT [ E FIXED ];
        DCL Value INV MyType INIT( ( 7 ) );
        DCL RIX REF INV MyType INIT(Value);
        MyTask: TASK;
            IF RIX.E == 7 THEN ; FIN;
        END;
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    assert.deepEqual(result.result.diagnostics, []);
    const value = result.result.usages.all.find(usage => usage.declaration.value === 'Value')!;
    const pointer = result.result.usages.all.find(usage => usage.declaration.value === 'RIX')!;
    assert.equal(value.initialized, true);
    assert.equal(value.addressTaken, true);
    assert.equal(value.unused, false);
    assert.equal(pointer.initialized, true);
    assert.equal(pointer.read, true);
    assert.equal(pointer.unused, false);
});

test('GLOBAL and implicit TASK MAIN are exempt from access-mode warnings', () => {
    const result = analyze(`
        DCL External FIXED GLOBAL, Local FIXED;
        Startup: TASK MAIN;
            Local := External;
        END;`);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.result.diagnostics.map(d => d.code),
        [SemanticDiagnosticCode.WrittenButNeverRead]);
    assert.equal(result.result.usages.all.find(u => u.declaration.value === 'Startup')?.accesses[0]?.kind,
        SymbolAccessKind.Implicit);
});

test('GET/PUT, READ/WRITE, TAKE/SEND and CONVERT classify data direction', () => {
    const result = analyze(`
        SPC Text DATION INOUT ALPHIC GLOBAL;
        SPC Binary DATION INOUT BASIC GLOBAL;
        SPC Port DATION INOUT BASIC GLOBAL;
        Startup: TASK MAIN;
            DCL FromGet FIXED, ToPut FIXED;
            DCL FromRead FIXED, ToWrite FIXED;
            DCL FromTake FIXED, ToSend FIXED;
            DCL FromConvert FIXED, ToConvert FIXED;
            DCL Buffer CHAR(30);
            GET FromGet FROM Text BY F(5);
            PUT ToPut TO Text BY F(5);
            READ FromRead FROM Binary;
            WRITE ToWrite TO Binary;
            TAKE FromTake FROM Port;
            SEND ToSend TO Port;
            CONVERT FromConvert FROM Buffer BY F(5);
            CONVERT ToConvert TO Buffer BY F(5);
        END;`);
    assert.deepEqual(result.syntax, []);
    const kind = (name: string) => result.result.usages.all.find(u => u.declaration.value === name)!.accesses[0]?.kind;
    for (const name of ['FromGet', 'FromRead', 'FromTake', 'FromConvert']) {
        assert.equal(kind(name), SymbolAccessKind.Write, name);
    }
    for (const name of ['ToPut', 'ToWrite', 'ToSend', 'ToConvert']) {
        assert.equal(kind(name), SymbolAccessKind.Read, name);
    }
});

test('IDENT actuals are address uses; do not infer read/write effects of the callee', () => {
    const result = analyze(`
        Writer: PROC(X FIXED IDENT); X := 1; END;
        Startup: TASK MAIN;
            DCL Passed FIXED, NotPassed FIXED;
            CALL Writer(Passed);
            NotPassed := 1;
        END;`);
    assert.deepEqual(result.syntax, []);
    const passed = result.result.usages.all.find(u => u.declaration.value === 'Passed')!;
    assert.equal(passed.addressTaken, true);
    assert.equal(passed.read || passed.written, false);
    assert.equal(passed.accesses[0].kind, SymbolAccessKind.Address);
    assert.ok(!result.result.diagnostics.some(d => d.message.includes("'Passed'")));
    assert.ok(result.result.diagnostics.some(d => d.code === SemanticDiagnosticCode.WrittenButNeverRead
        && d.message.includes("'NotPassed'")));
});

test('REF INIT references record address escapes and suppress access-mode warnings', () => {
    const result = analyze(`
        DCL Value FIXED;
        DCL Pointer REF FIXED INIT(Value);
        Startup: TASK MAIN;
            Value := 3;
            PUT Pointer TO Log;
        END;`);
    const value = result.result.usages.all.find(u => u.declaration.value === 'Value')!;
    assert.equal(value.addressTaken, true);
    assert.equal(value.accesses[0].kind, SymbolAccessKind.Address);
    assert.ok(!result.result.diagnostics.some(d =>
        d.code === SemanticDiagnosticCode.WrittenButNeverRead && d.message.includes("'Value'")));
});

test('REF INV FIXED INIT of an invariant constant is an address use', () => {
    const result = analyze(`
        DCL IX INV FIXED INIT(7);
        DCL RIX REF INV FIXED INIT(IX);
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    const ix = result.result.usages.all.find(u => u.declaration.value === 'IX')!;
    const rix = result.result.usages.all.find(u => u.declaration.value === 'RIX')!;
    assert.equal(ix.unused, false);
    assert.equal(ix.addressTaken, true);
    assert.equal(ix.accesses[0].kind, SymbolAccessKind.Address);
    assert.equal(rix.unused, true);
    assert.deepEqual(result.result.diagnostics.map(d => d.message),
        ["Symbol 'RIX' is unused."]);
});

test('a normal function-like PROC use is a bound symbol reference', () => {
    const result = analyze(`
        Calc: PROC(X FLOAT) RETURNS(FLOAT); RETURN(X); END;
        Runner: TASK MAIN;
            DCL Result FLOAT;
            Result := Calc(7.0);
        END;
    `);
    assert.deepEqual(result.syntax, []);
    const proc = result.result.usages.all.find(u => u.declaration.value === 'Calc')!;
    assert.equal(proc.unused, false);
    assert.equal(proc.references.length, 1);
});

test('REF value actuals take addresses; REF variables passed by value are read', () => {
    const result = analyze(`
        Accept: PROC(P REF FIXED); END;
        Startup: TASK MAIN;
            DCL Target FIXED, Ptr REF FIXED INIT(Target);
            CALL Accept(Target);
            CALL Accept(Ptr);
        END;`);
    assert.deepEqual(result.syntax, []);
    const target = result.result.usages.all.find(u => u.declaration.value === 'Target')!;
    const ptr = result.result.usages.all.find(u => u.declaration.value === 'Ptr')!;
    assert.equal(target.addressTaken, true);
    assert.equal(target.read, false);
    assert.equal(ptr.read, true);
    assert.equal(ptr.initialized, true);
    assert.ok(!result.result.diagnostics.some(d => d.message.includes("'Target'")));
    assert.ok(!result.result.diagnostics.some(d => d.message.includes("'Ptr'")));
});

test('RST output is a write, while ordinary format arguments are reads', () => {
    const result = analyze(`
        SPC Disk DATION INOUT ALPHIC GLOBAL;
        Startup: TASK MAIN;
            DCL Status FIXED, Width FIXED, Value FIXED;
            GET Value FROM Disk BY RST(Status), F(Width);
        END;`);
    assert.deepEqual(result.syntax, []);
    const kind = (name: string) => result.result.usages.all
        .find(u => u.declaration.value === name)!.accesses[0]?.kind;
    assert.equal(kind('Status'), SymbolAccessKind.Write);
    assert.equal(kind('Width'), SymbolAccessKind.Read);
    assert.equal(kind('Value'), SymbolAccessKind.Write);
});

test('repeated writes remain a single symbol-level warning without flow analysis', () => {
    const result = analyze(`
        Startup: TASK MAIN;
            DCL X FIXED;
            X := 1;
            X := 2;
            IF X > 0 THEN X := 3; FIN;
        END;`);
    assert.deepEqual(result.syntax, []);
    const usage = result.result.usages.all.find(u => u.declaration.value === 'X')!;
    assert.equal(usage.read, true);
    assert.equal(usage.written, true);
    assert.ok(!result.result.diagnostics.some(d => d.message.includes("'X'")));
});

test('user procedure named ABS is used when called in an expression', () => {
    const result = analyze(`ABS: PROC(X FLOAT) RETURNS(FLOAT); RETURN(X); END;
        Runner: TASK MAIN; DCL Result FLOAT; Result := ABS(7.0); END;`);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics.filter(d =>
        d.severity === SemanticDiagnosticSeverity.Error), []);
    assert.equal(result.result.usages.all.find(usage => usage.declaration.value === 'ABS')?.unused, false);
    assert.deepEqual(result.result.diagnostics.filter(d =>
        d.code === SemanticDiagnosticCode.UnusedSymbol), []);
});

test('ABS procedure occurrence in IF is a use even when the call has a type error', () => {
    const result = analyze(`ABS: PROC(X FLOAT) RETURNS(FLOAT); RETURN(X); END;
        Runner: TASK MAIN; IF ABS(7) > 0.0 THEN ; FIN; END;`);
    assert.deepEqual(result.syntax, []);
    assert.equal(result.result.usages.all.find(usage => usage.declaration.value === 'ABS')?.unused, false);
    assert.equal(result.result.diagnostics.some(d => d.code === SemanticDiagnosticCode.UnusedSymbol
        && /'ABS'/.test(d.message)), false);
});


test('only genuinely unnecessary declarations and write-only variables are tagged', () => {
    const result = analyze(`
        DCL Unused FIXED, Written FIXED, Read FIXED;
        Main: TASK MAIN;
            Written := Read;
        END;
    `);
    const byCode = (code: SemanticDiagnosticCode) => result.result.diagnostics
        .filter(d => d.code === code);
    for (const d of [...byCode(SemanticDiagnosticCode.UnusedSymbol),
                     ...byCode(SemanticDiagnosticCode.WrittenButNeverRead)]) {
        assert.deepEqual(d.tags, [ProblemTag.Unnecessary]);
    }
    for (const d of byCode(SemanticDiagnosticCode.ReadButNeverWritten)) {
        assert.equal(d.tags, undefined);
    }
});

test('Validator emits tagged unused warnings and inactive-region hints', async () => {
    const { Validator } = await import('../../validation/validator');
    const validator = new Validator(
        {} as ConstructorParameters<typeof Validator>[0],
        { get: () => undefined } as unknown as DocumentRegistry,
        logger
    );
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
DCL Unused FIXED;
#ifdef DISABLED
DCL Hidden FIXED;
#else
DCL Written FIXED;
#endif
Startup: TASK MAIN; Written := 7; END;
MODEND;`;
    const result = await validator.analyze(
        { uri: 'file:///inactive-usage.P', version: 1, getText: () => text } as Parameters<InstanceType<typeof Validator>['analyze']>[0],
        { macros: {}, warnOnCharTruncation: true } as Parameters<InstanceType<typeof Validator>['analyze']>[1]
    );
    const all = result.problems.toArray();
    const inactive = all.filter(d => d.message.startsWith('Inactive code'));
    assert.equal(inactive.length, 1);
    assert.deepEqual(inactive[0]!.tags, [ProblemTag.Unnecessary]);
    assert.equal(text.slice(inactive[0]!.location.span.start, inactive[0]!.location.span.end),
        'DCL Hidden FIXED;\n');
    assert.equal(all.some(d => d.message.includes("'Hidden'")), false);
    const unused = all.find(d => d.message.includes("'Unused'"));
    const written = all.find(d => d.message.includes("'Written'"));
    assert.deepEqual(unused?.tags, [ProblemTag.Unnecessary]);
    assert.deepEqual(written?.tags, [ProblemTag.Unnecessary]);
});

test('STRUCT REF component INIT binds its target and records an address use', () => {
    const result = analyze(`
        TYPE MyType STRUCT [ E FIXED ];
        TYPE MyType2 STRUCT [ E FIXED, R REF INV MyType ];
        DCL Value INV MyType INIT( ( 7 ) );
        DCL Value2 INV MyType INIT( ( 7 ) );
        DCL Value3 INV MyType2 INIT( 1, Value2 );
        MyTask: TASK;
            IF Value.E == 7 THEN ; FIN;
            IF Value3.R ISNT NIL THEN ; FIN;
        END;
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    assert.deepEqual(result.result.diagnostics, []);
    const value2 = result.result.usages.all.find(u => u.declaration.value === 'Value2')!;
    assert.equal(value2.unused, false);
    assert.equal(value2.addressTaken, true);
    assert.equal(value2.references.length, 1);
    assert.equal(value2.accesses[0].kind, SymbolAccessKind.Address);
    assert.equal(result.result.usages.all.find(u => u.declaration.value === 'Value3')?.initialized, true);
});

test('STRUCT REF component INIT binds the referenced declaration, not an unrelated symbol', () => {
    const result = analyze(`
        TYPE Cell STRUCT [ V FIXED ];
        TYPE WithPtr STRUCT [ Number FIXED, Pointer REF INV Cell ];
        DCL Referenced INV Cell INIT((1));
        DCL Other INV Cell INIT((2));
        DCL Box INV WithPtr INIT(3, Referenced);
        T: TASK;
            IF Box.Pointer ISNT NIL THEN ; FIN;
        END;
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    const referenced = result.result.usages.all.find(u => u.declaration.value === 'Referenced')!;
    const other = result.result.usages.all.find(u => u.declaration.value === 'Other')!;
    assert.equal(referenced.addressTaken, true);
    assert.equal(referenced.unused, false);
    assert.equal(other.unused, true);
});

test('nested STRUCT INIT resolves REF leaves through named structure components', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Inner STRUCT[Number FIXED, Pointer REF INV Cell];
        TYPE Outer STRUCT[Tag FIXED, Nested Inner];
        DCL Target INV Cell INIT(7);
        DCL Container INV Outer INIT(1, 2, Target);
        Worker: TASK;
            IF Container.Nested.Pointer ISNT NIL THEN ; FIN;
        END;
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    const target = result.result.usages.all.find(u => u.declaration.value === 'Target')!;
    assert.equal(target.addressTaken, true);
    assert.equal(target.unused, false);
    assert.equal(target.references.length, 1);
    assert.equal(result.semantic.referenceInitializerIdentifiers.size, 1);
    assert.equal(result.result.usages.lookupAccess(target.references[0].identifier)?.kind, SymbolAccessKind.Address);
});

test('STRUCT INIT resolves named FIXED constants and nested REF targets independently', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Inside STRUCT[Value FIXED, Pointer REF INV Cell];
        TYPE Box STRUCT[InsideData Inside];
        DCL Named INV FIXED INIT(4);
        DCL Target INV Cell INIT(3);
        DCL Container Box INIT(Named, Target);
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    const named = result.result.usages.all.find(u => u.declaration.value === 'Named')!;
    const target = result.result.usages.all.find(u => u.declaration.value === 'Target')!;
    assert.equal(named.read, true);
    assert.equal(named.addressTaken, false);
    assert.equal(target.addressTaken, true);
    assert.equal(target.read, false);
});

test('STRUCT INIT visits REF fields inside an array component', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Box STRUCT[Items(2) REF INV Cell, Last REF INV Cell];
        DCL First INV Cell INIT(1);
        DCL Second INV Cell INIT(2);
        DCL LastOne INV Cell INIT(3);
        DCL Container INV Box INIT(First, Second, LastOne);
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    for (const name of ['First', 'Second', 'LastOne']) {
        const usage = result.result.usages.all.find(u => u.declaration.value === name)!;
        assert.equal(usage.addressTaken, true, name);
        assert.equal(usage.unused, false, name);
        assert.equal(usage.references.length, 1, name);
    }
});

test('ARRAY of STRUCT INIT resolves repeated nested REF leaves', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Inner STRUCT[Pointer REF INV Cell];
        TYPE Outer STRUCT[Number FIXED, Nested Inner];
        DCL First INV Cell INIT(1);
        DCL Second INV Cell INIT(2);
        DCL Boxes(2) INV Outer INIT(10, First, 11, Second);
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    for (const name of ['First', 'Second']) {
        const usage = result.result.usages.all.find(u => u.declaration.value === name)!;
        assert.equal(usage.addressTaken, true, name);
        assert.equal(usage.unused, false, name);
    }
});

test('multiple STRUCT identifiers receive separate INIT element ranges', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Box STRUCT[Number FIXED, Pointer REF INV Cell];
        DCL First INV Cell INIT(1);
        DCL Second INV Cell INIT(2);
        DCL (Box1, Box2) INV Box INIT(11, First, 12, Second);
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    for (const name of ['First', 'Second']) {
        const usage = result.result.usages.all.find(u => u.declaration.value === name)!;
        assert.equal(usage.addressTaken, true, name);
        assert.equal(usage.references.length, 1, name);
    }
});

test('invalid nested REF initializer is bound for navigation but not marked as address-taken', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Box STRUCT[Nested STRUCT[P REF INV Cell]];
        DCL Wrong FIXED;
        DCL Container Box INIT(Wrong);
    `);
    assert.deepEqual(result.syntax, []);
    assert.ok(result.semantic.diagnostics.some(d => d.message.includes('REF')));
    const wrong = result.result.usages.all.find(u => u.declaration.value === 'Wrong')!;
    assert.equal(wrong.addressTaken, false);
    assert.equal(result.semantic.referenceInitializerIdentifiers.size, 0);
});

test('named ARRAY types nested inside STRUCT resolve without expanding large arrays', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Slot STRUCT[R REF INV Cell];
        TYPE Slots(2) Slot;
        TYPE Outer STRUCT[Items Slots, Last REF INV Cell];
        DCL First INV Cell INIT(1);
        DCL Second INV Cell INIT(2);
        DCL Third INV Cell INIT(3);
        DCL Container Outer INIT(First, Second, Third);
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    assert.equal(result.semantic.referenceInitializerIdentifiers.size, 3);
    for (const name of ['First', 'Second', 'Third']) {
        const usage = result.result.usages.all.find(u => u.declaration.value === name)!;
        assert.equal(usage.addressTaken, true, name);
    }
    assert.equal(result.semantic.withAdditionalDiagnostics([]).referenceInitializerIdentifiers.size, 3);
    assert.equal(result.enriched.referenceInitializerIdentifiers.size, 3);
});

test('ARRAY of STRUCT with an initialization prefix still binds explicit REF names', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Outer STRUCT[N FIXED, R REF INV Cell];
        DCL First INV Cell INIT(1);
        DCL Many(1000000) Outer INIT(3, First);
    `);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    const first = result.result.usages.all.find(u => u.declaration.value === 'First')!;
    assert.equal(first.addressTaken, true);
    assert.equal(first.references.length, 1);
});

test('an incomplete mixed STRUCT/ARRAY INIT never invents a REF binding', () => {
    const result = analyze(`
        TYPE Cell STRUCT[E FIXED];
        TYPE Box STRUCT[Items(2) FIXED, Pointer REF INV Cell];
        DCL Target INV Cell INIT(3);
        DCL Container Box INIT(1, Target);
    `);
    assert.deepEqual(result.syntax, []);
    assert.equal(result.semantic.referenceInitializerIdentifiers.size, 0);
    const target = result.result.usages.all.find(u => u.declaration.value === 'Target')!;
    assert.equal(target.addressTaken, false);
});

test('reference assignment and explicit dereference count as uses', () => {
    const result = analyze(`
        DCL X FIXED;
        DCL R REF FIXED;
        P1: PROC;
            R = X;
            CONT R = 0;
        END;`);
    assert.deepEqual(result.syntax, []);
    const r = result.result.usages.all.find(u => u.declaration.value === 'R')!;
    assert.equal(r.unused, false);
    assert.deepEqual(r.accesses.map(a => a.kind), [SymbolAccessKind.Write, SymbolAccessKind.Read]);
    const x = result.result.usages.all.find(u => u.declaration.value === 'X')!;
    assert.deepEqual(x.accesses.map(a => a.kind), [SymbolAccessKind.Address]);
});

test('reference assignment through an indexed structure takes the address of the source', () => {
    const result = analyze(`
        DCL X FIXED;
        TYPE SRX STRUCT [ R REF FIXED ];
        DCL RX (2) SRX;
        P1: PROC;
            RX(1).R = X;
            CONT RX(1).R = 0;
        END;`);
    assert.deepEqual(result.syntax, []);
    const x = result.result.usages.all.find(u => u.declaration.value === 'X')!;
    assert.deepEqual(x.accesses.map(a => a.kind), [SymbolAccessKind.Address]);
    assert.equal(result.result.diagnostics.some(d =>
        d.code === SemanticDiagnosticCode.ReadButNeverWritten), false);
});

test('assignments use the selected source and target types, not their base symbols', () => {
    const result = analyze(`
        TYPE Slot STRUCT [ R REF FIXED, V FIXED ];
        DCL Items(2) Slot;
        DCL Pointer REF FIXED;
        DCL Value FIXED;
        P1: PROC;
            Pointer = Items(1).R;
            Pointer = Items(2).V;
            CONT Items(1).R = Value;
        END;`);
    assert.deepEqual(result.syntax, []);
    assert.deepEqual(result.semantic.diagnostics, []);
    const items = result.result.usages.all.find(u => u.declaration.value === 'Items')!;
    assert.deepEqual(items.accesses.map(a => a.kind), [
        SymbolAccessKind.Read, SymbolAccessKind.Address, SymbolAccessKind.Read
    ]);
    const value = result.result.usages.all.find(u => u.declaration.value === 'Value')!;
    assert.equal(value.addressTaken, false);
    assert.equal(value.read, true);
    assert.deepEqual(result.result.diagnostics.filter(d =>
        d.code === SemanticDiagnosticCode.ReadButNeverWritten).map(d => d.message), [
        "Variable 'Value' is read but never written."
    ]);
});


test('SIZEOF uses type information, not the value of direct objects', () => {
    const r = analyze(`
        TYPE Header STRUCT[Value FIXED];
        DCL H Header;
        DCL B CHAR(100);
        DCL A(10) FIXED;
        DCL N FIXED GLOBAL;
        Main: TASK;
            N = SIZEOF(H);
            N = SIZEOF B;
            N = SIZEOF((A));
        END;`);
    assert.deepEqual(r.syntax, []);
    for (const index of [r.enriched.symbolUsages,
        decodeSemanticGraph(structuredClone(encodeSemanticGraph(r.ast, r.enriched, [r.source]))).context.symbolUsages]) {
        for (const name of ['H', 'B', 'A']) {
            const usage = index.all.find(u => u.declaration.value === name)!;
            assert.ok(usage, name);
            assert.deepEqual(usage.accesses.map(a => a.kind), [SymbolAccessKind.TypeInformation], name);
            assert.equal(usage.read, false, name);
            assert.equal(usage.written, false, name);
            assert.equal(usage.unused, false, name);
            assert.equal(index.lookupAccess(usage.references[0]!.identifier)?.kind, SymbolAccessKind.TypeInformation);
        }
    }
    assert.deepEqual(r.result.diagnostics, []);
});

test('SIZEOF does not conceal actual reads or unused stored values', () => {
    const r = analyze(`
        DCL X FIXED;
        DCL Y FIXED;
        DCL N FIXED GLOBAL;
        Main: TASK;
            Y = 5;
            N = SIZEOF(X);
            N = SIZEOF(Y);
            N = X;
        END;`);
    assert.deepEqual(r.syntax, []);
    const access = (name: string) => r.result.usages.all.find(u => u.declaration.value === name)!;
    assert.deepEqual(access('X').accesses.map(a => a.kind), [SymbolAccessKind.TypeInformation, SymbolAccessKind.Read]);
    assert.deepEqual(access('Y').accesses.map(a => a.kind), [SymbolAccessKind.Write, SymbolAccessKind.TypeInformation]);
    assert.deepEqual(r.result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.ReadButNeverWritten, SemanticDiagnosticCode.WrittenButNeverRead]);
});

test('a user-defined function called SIZEOF still reads its actual parameter', () => {
    const r = analyze(`
        SIZEOF: PROC(X FIXED) RETURNS(FIXED); RETURN(X); END;
        DCL A FIXED;
        DCL N FIXED GLOBAL;
        Main: TASK; N = SIZEOF(A); END;`);
    assert.deepEqual(r.syntax, []);
    const usage = r.result.usages.all.find(u => u.declaration.value === 'A')!;
    assert.deepEqual(usage.accesses.map(a => a.kind), [SymbolAccessKind.Read]);
    assert.equal(r.result.diagnostics.some(d => d.code === SemanticDiagnosticCode.ReadButNeverWritten && d.message.includes("'A'")), true);
});

test('SIZEOF retains conservative access classification for REF, virtual arrays, and selectors', () => {
    const r = analyze(`
        DCL R REF CHAR(10);
        DCL A(10) FIXED;
        DCL I FIXED;
        DCL N FIXED GLOBAL;
        P: PROC(V() FIXED IDENT) GLOBAL;
            N = SIZEOF(V);
        END;
        Main: TASK;
            N = SIZEOF(R);
            N = SIZEOF(A(I));
        END;`);
    assert.deepEqual(r.syntax, []);
    for (const name of ['R', 'A', 'I', 'V']) {
        const usage = r.result.usages.all.find(u => u.declaration.value === name)!;
        assert.ok(usage, name);
        assert.deepEqual(usage.accesses.map(a => a.kind), [SymbolAccessKind.Read], name);
    }
});


test('SIZEOF does not classify a parameterless function call as object metadata', () => {
    const r = analyze(`
        F: PROC RETURNS(FIXED); RETURN(1); END;
        DCL N FIXED GLOBAL;
        Main: TASK; N = SIZEOF(F); END;`);
    assert.deepEqual(r.syntax, []);
    const usage = r.result.usages.all.find(u => u.declaration.value === 'F')!;
    assert.deepEqual(usage.accesses.map(a => a.kind), [SymbolAccessKind.Read]);
});


test('Validator and AnalysisResult transport preserve SIZEOF usage and diagnostics', async () => {
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
        DCL Buffer CHAR(100);
        DCL N FIXED GLOBAL;
        Main: TASK; N = SIZEOF(Buffer); END;
        MODEND;`;
    const document = { uri: 'file:///sizeof.P', getText: () => text } as Parameters<Validator['analyze']>[0];
    const original = await new Validator(logger).analyze(document, defaultSettings, { resolveInclude() { return null; } });
    const wire = encodeAnalysisResult(original);
    const restored = decodeAnalysisResult(structuredClone(wire));
    assert.deepEqual(encodeAnalysisResult(restored), wire);
    for (const result of [original, restored]) {
        assert.equal(result.hasErrors(), false);
        assert.equal([...result.problems].some(p => p.message.includes("'Buffer'")), false);
        const index = result.rootAnalysis.semanticContext!.symbolUsages;
        const usage = index.all.find(u => u.declaration.value === 'Buffer')!;
        assert.equal(usage.read, false);
        assert.equal(usage.written, false);
        assert.equal(usage.unused, false);
        assert.equal(index.lookupAccess(usage.references[0]!.identifier)?.kind, SymbolAccessKind.TypeInformation);
    }
});

test('FIT reads only the left value and uses right numeric type information', () => {
    const r = analyze(`
        TYPE Wide FIXED(31);
        DCL X FIXED(15);
        DCL Precision Wide;
        DCL F FLOAT(23);
        DCL Double FLOAT(31);
        DCL N Wide GLOBAL;
        DCL OutFloat FLOAT(31) GLOBAL;
        Main: TASK;
            N = X FIT (Precision);
            OutFloat = F FIT Double;
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    const access = (name: string) => r.result.usages.all.find(u => u.declaration.value === name)!;
    for (const name of ['Precision', 'Double']) {
        assert.deepEqual(access(name).accesses.map(a => a.kind), [SymbolAccessKind.TypeInformation]);
        assert.equal(access(name).unused, false);
        assert.equal(access(name).read, false);
    }
    for (const name of ['X', 'F']) assert.deepEqual(access(name).accesses.map(a => a.kind), [SymbolAccessKind.Read]);
    assert.deepEqual(r.result.diagnostics.map(d => d.message), [
        "Variable 'X' is read but never written.",
        "Variable 'F' is read but never written."
    ]);
});

test('LWB and UPB use direct concrete array bounds and CHAR length, not stored values', () => {
    const r = analyze(`
        DCL A(2:10, 3:12) FIXED;
        DCL C CHAR(10);
        DCL Dim FIXED;
        DCL N FIXED(31) GLOBAL;
        Main: TASK;
            N = LWB A;
            N = UPB(A);
            N = LWB((A));
            N = 2 UPB A;
            N = Dim LWB (A);
            N = UPB C;
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    for (const index of [r.enriched.symbolUsages,
        decodeSemanticGraph(structuredClone(encodeSemanticGraph(r.ast, r.enriched, [r.source]))).context.symbolUsages]) {
        for (const [name, count] of [['A', 5], ['C', 1]] as const) {
            const usage = index.all.find(u => u.declaration.value === name)!;
            assert.deepEqual(usage.accesses.map(a => a.kind), Array(count).fill(SymbolAccessKind.DimensionInformation));
            assert.equal(usage.read, false);
            assert.equal(usage.unused, false);
            assert.equal(index.lookupAccess(usage.references[0]!.identifier)?.kind, SymbolAccessKind.DimensionInformation);
        }
        const dim = index.all.find(u => u.declaration.value === 'Dim')!;
        assert.deepEqual(dim.accesses.map(a => a.kind), [SymbolAccessKind.Read]);
    }
    assert.deepEqual(r.result.diagnostics.map(d => d.message), ["Variable 'Dim' is read but never written."]);
});

test('direct virtual array bound access uses descriptor information, not element values', () => {
    const r = analyze(`
        P: PROC(A(,) FIXED IDENT) RETURNS(FIXED(31)) GLOBAL;
            RETURN(LWB A + 2 UPB A);
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    const usage = r.result.usages.all.find(u => u.declaration.value === 'A')!;
    assert.deepEqual(usage.accesses.map(a => a.kind), [SymbolAccessKind.DimensionInformation, SymbolAccessKind.DimensionInformation]);
    assert.equal(usage.read, false);
});

test('metadata access does not conceal actual reads and writes', () => {
    const r = analyze(`
        DCL A(10) FIXED;
        DCL B FIXED;
        DCL N FIXED(31) GLOBAL;
        Main: TASK;
            N = UPB A;
            N = A(1);
            B = 2;
            N = 1 FIT B;
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    const usage = (name: string) => r.result.usages.all.find(u => u.declaration.value === name)!;
    assert.deepEqual(usage('A').accesses.map(a => a.kind), [SymbolAccessKind.DimensionInformation, SymbolAccessKind.Read]);
    assert.deepEqual(usage('B').accesses.map(a => a.kind), [SymbolAccessKind.Write, SymbolAccessKind.TypeInformation]);
    assert.deepEqual(r.result.diagnostics.map(d => d.code), [SemanticDiagnosticCode.ReadButNeverWritten, SemanticDiagnosticCode.WrittenButNeverRead]);
});

test('bound operator spelling alone does not classify calls, selectors or invalid expressions as metadata', () => {
    const r = analyze(`
        UPB: PROC(X FIXED) RETURNS(FIXED); RETURN(X); END;
        DCL X FIXED;
        DCL A(10) FIXED;
        DCL I FIXED;
        DCL R REF FIXED;
        DCL N FIXED(31) GLOBAL;
        Main: TASK;
            N = UPB(X);
            N = 1 FIT A(I);
            N = 1 FIT R;
            N = 2 UPB A;
        END;`);
    assert.deepEqual(r.syntax, []);
    for (const name of ['X', 'I', 'R']) {
        const u = r.result.usages.all.find(u => u.declaration.value === name)!;
        assert.deepEqual(u.accesses.map(a => a.kind), [SymbolAccessKind.Read], name);
    }
    const a = r.result.usages.all.find(u => u.declaration.value === 'A')!;
    assert.deepEqual(a.accesses.map(x => x.kind), [SymbolAccessKind.Read, SymbolAccessKind.Read]);
});

test('AnalysisResult transport retains both metadata categories', async () => {
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
        DCL A(10) FIXED;
        DCL B FIXED(31);
        DCL N FIXED(31) GLOBAL;
        Main: TASK; N = UPB(A); N = 1 FIT B; END;
        MODEND;`;
    const document = { uri: 'file:///metadata.P', getText: () => text } as Parameters<Validator['analyze']>[0];
    const original = await new Validator(logger).analyze(document, defaultSettings, { resolveInclude() { return null; } });
    const wire = encodeAnalysisResult(original);
    const restored = decodeAnalysisResult(structuredClone(wire));
    assert.deepEqual(encodeAnalysisResult(restored), wire);
    for (const result of [original, restored]) {
        assert.equal(result.hasErrors(), false);
        const index = result.rootAnalysis.semanticContext!.symbolUsages;
        for (const [name, kind] of [['A', SymbolAccessKind.DimensionInformation], ['B', SymbolAccessKind.TypeInformation]] as const) {
            const u = index.all.find(u => u.declaration.value === name)!;
            assert.equal(index.lookupAccess(u.references[0]!.identifier)?.kind, kind);
            assert.equal(u.read, false);
            assert.equal(u.unused, false);
            assert.equal([...result.problems].some(p => p.message.includes(`'${name}'`)), false);
        }
    }
});

test('implicit REF selectors read the pointer, not write it or take its address', () => {
    const r = analyze(`
        TYPE TextPtr REF CHAR(3);
        TYPE Cell STRUCT[Value FIXED];
        DCL Text CHAR(3), P TextPtr;
        DCL Obj Cell, Q REF Cell;
        DCL A(10) FIXED, F REF () FIXED;
        DCL I FIXED INIT(1), Result REF FIXED;
        Main: TASK;
            P = Text;
            P.CHAR(I) = 'a';
            Q = Obj;
            Q.Value = 2;
            Result = Q.Value;
            F = A;
            F(I) = 3;
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    for (const index of [r.enriched.symbolUsages,
        decodeSemanticGraph(structuredClone(encodeSemanticGraph(r.ast, r.enriched, [r.source]))).context.symbolUsages]) {
        const accesses = (name: string) => index.all.find(u => u.declaration.value === name)!.accesses.map(a => a.kind);
        assert.deepEqual(accesses('P'), [SymbolAccessKind.Write, SymbolAccessKind.Read]);
        assert.deepEqual(accesses('Q'), [SymbolAccessKind.Write, SymbolAccessKind.Read, SymbolAccessKind.Read]);
        assert.deepEqual(accesses('F'), [SymbolAccessKind.Write, SymbolAccessKind.Read]);
        assert.deepEqual(accesses('I'), [SymbolAccessKind.Read, SymbolAccessKind.Read]);
        for (const name of ['Text', 'Obj', 'A']) assert.deepEqual(accesses(name), [SymbolAccessKind.Address]);
    }
    for (const name of ['P', 'Q', 'F']) assert.ok(!r.result.diagnostics.some(d => d.message.includes(`'${name}'`)));
});

test('a REF boundary within an aggregate separates pointer reads from direct component writes', () => {
    const r = analyze(`
        TYPE Cell STRUCT[Value FIXED];
        TYPE Holder STRUCT[Link REF Cell];
        DCL Obj Cell, H Holder, Items(2) REF Cell;
        DCL Q REF Cell;
        Main: TASK;
            H.Link = Obj;
            H.Link.Value = 1;
            Items(1) = Obj;
            Items(1).Value = 2;
            Q = H.Link;
            Q = Items(1);
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    for (const name of ['H', 'Items']) {
        const u = r.result.usages.all.find(u => u.declaration.value === name)!;
        assert.deepEqual(u.accesses.map(a => a.kind), [SymbolAccessKind.Write, SymbolAccessKind.Read, SymbolAccessKind.Read]);
        assert.equal(u.addressTaken, false);
    }
    const q = r.result.usages.all.find(u => u.declaration.value === 'Q')!;
    assert.deepEqual(q.accesses.map(a => a.kind), [SymbolAccessKind.Write, SymbolAccessKind.Write]);
});

test('REF values and non-REF IDENT consume a pointer; REF IDENT exposes its storage', () => {
    const r = analyze(`
        TYPE Cell STRUCT[Value FIXED];
        TYPE Holder STRUCT[Link REF Cell];
        DCL Obj Cell, P REF Cell, H Holder, Items(2) REF Cell;
        DCL N FIXED GLOBAL;
        Change: PROC(X Cell IDENT); END;
        ResetPtr: PROC(X REF Cell IDENT); END;
        TakePtr: PROC(X REF Cell); END;
        F: PROC(X INV Cell IDENT) RETURNS(FIXED); RETURN(1); END;
        Main: TASK;
            P = Obj;
            CALL Change(P);
            CALL ResetPtr((P));
            N = F(P);
            CALL Change(Obj);
            H.Link = Obj;
            CALL TakePtr(H.Link);
            CALL ResetPtr(H.Link);
            Items(1) = Obj;
            CALL TakePtr(Items(1));
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    const accesses = (name: string) => r.result.usages.all.find(u => u.declaration.value === name)!.accesses.map(a => a.kind);
    assert.deepEqual(accesses('P'), [SymbolAccessKind.Write, SymbolAccessKind.Read, SymbolAccessKind.Address, SymbolAccessKind.Read]);
    assert.deepEqual(accesses('Obj'), [SymbolAccessKind.Address, SymbolAccessKind.Address, SymbolAccessKind.Address, SymbolAccessKind.Address]);
    assert.deepEqual(accesses('H'), [SymbolAccessKind.Write, SymbolAccessKind.Read, SymbolAccessKind.Address]);
    assert.deepEqual(accesses('Items'), [SymbolAccessKind.Write, SymbolAccessKind.Read]);
});

test('input transfers through typed REF read the pointer, ordinary destinations still get written', () => {
    const r = analyze(`
        SPC Disk DATION INOUT ALPHIC GLOBAL;
        SPC Device DATION IN BASIC GLOBAL;
        DCL X FIXED, R REF FIXED, B CHAR(10), P REF CHAR(10);
        DCL A(10) FIXED, F REF () FIXED;
        Main: TASK;
            R = X;
            P = B;
            F = A;
            GET R FROM Disk BY F(5);
            TAKE R FROM Device;
            READ R FROM Disk;
            READ F FROM Disk;
            CONVERT 1 TO P BY F(5);
            GET X FROM Disk BY F(5);
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    const accesses = (name: string) => r.result.usages.all.find(u => u.declaration.value === name)!.accesses.map(a => a.kind);
    assert.deepEqual(accesses('R'), [SymbolAccessKind.Write, SymbolAccessKind.Read, SymbolAccessKind.Read, SymbolAccessKind.Read]);
    assert.deepEqual(accesses('P'), [SymbolAccessKind.Write, SymbolAccessKind.Read]);
    assert.deepEqual(accesses('F'), [SymbolAccessKind.Write, SymbolAccessKind.Read]);
    assert.deepEqual(accesses('X'), [SymbolAccessKind.Address, SymbolAccessKind.Write]);
});

test('selected REF return transfers the pointer, not the address of its aggregate', () => {
    const r = analyze(`
        TYPE Holder STRUCT[Link REF FIXED, Value FIXED];
        DCL H Holder, A(2) REF FIXED;
        F: PROC RETURNS(REF FIXED); RETURN(H.Link); END;
        G: PROC RETURNS(REF FIXED); RETURN((A(1))); END;
        K: PROC RETURNS(REF FIXED); RETURN(H.Value); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    const accesses = (name: string) => r.result.usages.all.find(u => u.declaration.value === name)!.accesses.map(a => a.kind);
    assert.deepEqual(accesses('H'), [SymbolAccessKind.Read, SymbolAccessKind.Address]);
    assert.deepEqual(accesses('A'), [SymbolAccessKind.Read]);
});

test('a pointer used only to write through is still read and can trigger a missing-write warning', () => {
    const r = analyze(`
        TYPE Cell STRUCT[Value FIXED];
        DCL R REF Cell;
        Main: TASK; R.Value = 1; END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    const u = r.result.usages.all.find(u => u.declaration.value === 'R')!;
    assert.deepEqual(u.accesses.map(a => a.kind), [SymbolAccessKind.Read]);
    assert.equal(r.result.diagnostics.some(d => d.code === SemanticDiagnosticCode.ReadButNeverWritten && d.message.includes("'R'")), true);
});

test('synchronization fields are used without ordinary value-access warnings', () => {
    const r = analyze(`
        DCL S(3) SEMA;
        DCL B(2, 3) BOLT;
        DCL Single SEMA;
        DCL Lock BOLT;
        Main: TASK MAIN;
            REQUEST S(1), Single;
            RELEASE S(2), Single;
            ENTER B(1, 2), Lock;
            LEAVE B(1, 2), Lock;
        END;
    `);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    assert.deepEqual(r.result.diagnostics, []);
    for (const name of ['S', 'B', 'Single', 'Lock']) {
        const usage = r.result.usages.all.find(u => u.declaration.value === name)!;
        assert.equal(usage.unused, false, name);
        assert.equal(usage.read, true, name);
        assert.equal(usage.written, false, name);
        assert.equal(usage.addressTaken, false, name);
        assert.equal(usage.uncertain, false, name);
    }
});

test('unused resource fields still receive unused symbol diagnostics', () => {
    assert.deepEqual(unused(`DCL S(2) SEMA; DCL B(3) BOLT;`), ['S', 'B']);
});

test('ordinary fields, REF fields and mixed aggregates keep value-access warnings', () => {
    const r = analyze(`
        TYPE Number FIXED;
        TYPE Values(2) Number;
        TYPE State STRUCT[Gate SEMA, Value FIXED];
        DCL A Values;
        DCL B(2) FIXED;
        DCL R(2) REF SEMA;
        DCL S SEMA;
        DCL H(2) State;
        Main: TASK MAIN;
            B(1) = A(1);
            R(1) = S;
            B(2) = H(1).Value;
        END;
    `);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    assert.deepEqual(r.result.diagnostics.map(d => [d.code, d.message.match(/'([^']+)'/)?.[1]]), [
        [SemanticDiagnosticCode.ReadButNeverWritten, 'A'],
        [SemanticDiagnosticCode.WrittenButNeverRead, 'B'],
        [SemanticDiagnosticCode.WrittenButNeverRead, 'R'],
        [SemanticDiagnosticCode.ReadButNeverWritten, 'H']
    ]);
});

test('selected operator overloads classify IDENT and value operands using their actual signature', () => {
    const r = analyze(`
        TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A Pair IDENT, B FIXED(15)) RETURNS(Pair);
            A.Value = B; RETURN(A); END;
        OPERATOR +(A INV Pair IDENT, B INV FIXED(31) IDENT) RETURNS(Pair);
            RETURN(A); END;
        OPERATOR ==(A INV Pair IDENT, B INV Pair IDENT) RETURNS(BIT);
            RETURN(A.Value == B.Value); END;
        DCL X Pair, Y Pair, N FIXED(15), W FIXED(31), Flag BIT GLOBAL;
        Main: TASK MAIN;
            X = X + N;
            Y = (Y) + (W);
            Flag = X EQ Y;
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    assert.equal(r.semantic.operators.bindings.size, 3);
    for (const index of [r.enriched.symbolUsages,
        decodeSemanticGraph(structuredClone(encodeSemanticGraph(r.ast, r.enriched, [r.source]))).context.symbolUsages]) {
        const accesses = (name: string) => index.all.find(u => u.declaration.value === name)!.accesses.map(a => a.kind);
        assert.deepEqual(accesses('X'), [SymbolAccessKind.Write, SymbolAccessKind.Address, SymbolAccessKind.Address]);
        assert.deepEqual(accesses('Y'), [SymbolAccessKind.Write, SymbolAccessKind.Address, SymbolAccessKind.Address]);
        assert.deepEqual(accesses('N'), [SymbolAccessKind.Read]);
        assert.deepEqual(accesses('W'), [SymbolAccessKind.Address]);
    }
    assert.ok(r.result.diagnostics.some(d => d.code === SemanticDiagnosticCode.ReadButNeverWritten && d.message.includes("'N'")));
    for (const name of ['X', 'Y', 'W']) assert.ok(!r.result.diagnostics.some(d => d.message.includes(`'${name}'`)));
});

test('operator REF transfers and selector boundaries use the shared formal access rules', () => {
    const r = analyze(`
        TYPE Pair STRUCT[Value FIXED];
        TYPE Holder STRUCT[Link REF FIXED];
        OPERATOR +(A INV Pair IDENT, B REF FIXED) RETURNS(Pair); RETURN(A); END;
        OPERATOR -(A INV Pair IDENT, B REF FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR *(A INV Pair IDENT, B INV FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        DCL X Pair, V FIXED, R REF FIXED, H Holder, Q REF Holder, I FIXED, Items(2) FIXED;
        Main: TASK MAIN;
            R = V;
            H.Link = V;
            Q = H;
            X = X + V;
            X = X + R;
            X = X - R;
            X = X * R;
            X = X + H.Link;
            X = X - H.Link;
            X = X - Q.Link;
            X = X + Items(I);
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics, []);
    assert.equal(r.semantic.operators.bindings.size, 8);
    const accesses = (name: string) => r.result.usages.all.find(u => u.declaration.value === name)!.accesses.map(a => a.kind);
    assert.deepEqual(accesses('R'), [SymbolAccessKind.Write, SymbolAccessKind.Read, SymbolAccessKind.Address, SymbolAccessKind.Read]);
    assert.deepEqual(accesses('V'), [SymbolAccessKind.Address, SymbolAccessKind.Address, SymbolAccessKind.Address]);
    assert.deepEqual(accesses('H'), [SymbolAccessKind.Write, SymbolAccessKind.Address, SymbolAccessKind.Read, SymbolAccessKind.Address]);
    assert.deepEqual(accesses('Q'), [SymbolAccessKind.Write, SymbolAccessKind.Read]);
    assert.deepEqual(accesses('Items'), [SymbolAccessKind.Address]);
    assert.deepEqual(accesses('I'), [SymbolAccessKind.Read]);
});

test('intrinsic operators ignore overloads; matching overloads use the first declaration attributes', () => {
    const r = analyze(`
        TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A FIXED IDENT, B FIXED IDENT) RETURNS(FIXED); RETURN(A); END;
        OPERATOR +(A INV Pair IDENT, B FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR +(A INV Pair IDENT, B FIXED) RETURNS(Pair); RETURN(A); END;
        DCL X Pair, N FIXED, M FIXED, W FIXED GLOBAL;
        Main: TASK MAIN;
            W = N + M;
            X = X + N;
        END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics.map(d => d.code), []);
    assert.equal(r.semantic.operators.bindings.size, 1);
    const accesses = (name: string) => r.result.usages.all.find(u => u.declaration.value === name)!.accesses.map(a => a.kind);
    assert.deepEqual(accesses('N'), [SymbolAccessKind.Read, SymbolAccessKind.Address]);
    assert.deepEqual(accesses('M'), [SymbolAccessKind.Read]);
    assert.deepEqual(accesses('X'), [SymbolAccessKind.Write, SymbolAccessKind.Address]);
});

test('unsupported monadic plus does not introduce an overload or its access attributes', () => {
    const r = analyze(`
        TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT) RETURNS(Pair); RETURN(A); END;
        DCL X Pair, Y Pair GLOBAL;
        Main: TASK MAIN; Y = +(X); END;`);
    assert.deepEqual(r.syntax, []);
    assert.deepEqual(r.semantic.diagnostics.map(d=>d.code), [
        SemanticDiagnosticCode.UnsupportedOperatorDeclaration, SemanticDiagnosticCode.InvalidExpressionOperands]);
    assert.equal(r.semantic.operators.bindings.size, 0);
});

test('compiler directive values and existence are uses without runtime reads', async () => {
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
DCL Exists INV CHAR(1) INIT('x');
DCL ValueOnly INV FIXED INIT(2);
#DEFINE Derived = ValueOnly * (2 + 1);
#DEFINE Off = 0;
#DEFINE Skipped = 1;
DCL Ordinary FIXED;
#IFDEF Exists;
#IF Derived > 0;
!:Off @
#FIN;
#FIN;
#IFUDEF Exists;
!:Skipped @
#FIN;
#IFDEF Ordinary;
!:Skipped @
#FIN;
#IFUDEF Missing;
DCL Result FIXED GLOBAL;
#FIN;
Main: TASK MAIN; Result = 1; END;
MODEND;`;
    const document = { uri: 'file:///compiler-usage.P', getText: () => text } as Parameters<Validator['analyze']>[0];
    const original = await new Validator(logger).analyze(document, defaultSettings, { resolveInclude() { return null; } });
    assert.equal(original.hasErrors(), false, [...original.problems].map(p => p.message).join('\n'));
    const wire = encodeAnalysisResult(original);
    const restored = decodeAnalysisResult(structuredClone(wire));
    assert.deepEqual(encodeAnalysisResult(restored), wire);
    for (const result of [original, restored]) {
        const index = result.rootAnalysis.semanticContext!.symbolUsages;
        for (const [name, kinds] of [
            ['Exists', [SymbolAccessKind.Existence, SymbolAccessKind.Existence]],
            ['ValueOnly', [SymbolAccessKind.CompilerConstantValue]],
            ['Derived', [SymbolAccessKind.CompilerConstantValue]],
            ['Off', [SymbolAccessKind.CompilerConstantValue]],
            ['Skipped', []], ['Ordinary', []]
        ] as const) {
            const usage = index.all.find(u => u.declaration.value === name)!;
            assert.ok(usage, name);
            assert.deepEqual(usage.accesses.map(a => a.kind), kinds, name);
            assert.equal(usage.read, false, name);
            assert.equal(usage.written, false, name);
            assert.equal(usage.unused, kinds.length === 0, name);
            for (const access of usage.accesses) {
                assert.equal(index.lookupAccess(access.reference!.identifier), access);
                assert.equal(result.rootAnalysis.semanticContext!.bindings.get(access.reference!.identifier), usage.symbol);
            }
        }
        assert.ok(!index.all.some(u => u.declaration.value === 'Missing'));
    }
});

test('compiler value and runtime reads coexist on the same declaration', async () => {
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
DCL Flag INV FIXED INIT(1);
DCL Output FIXED GLOBAL;
#IF Flag == 1;
Main: TASK MAIN; Output = Flag; END;
#FIN;
MODEND;`;
    const original = await new Validator(logger).analyze(
        {uri: 'file:///mixed-compiler-usage.P', getText: () => text} as Parameters<Validator['analyze']>[0],
        defaultSettings, { resolveInclude() { return null; } });
    assert.equal(original.hasErrors(), false, [...original.problems].map(p => p.message).join('\n'));
    const usage = original.rootAnalysis.semanticContext!.symbolUsages.all.find(u => u.declaration.value === 'Flag')!;
    assert.equal(usage.read, true);
    assert.equal(usage.unused, false);
    assert.deepEqual(usage.accesses.map(a => a.kind).sort(),
        [SymbolAccessKind.CompilerConstantValue, SymbolAccessKind.Read].sort());
});

test('write-only and unused warnings are specific to the active compiler configuration', async () => {
    for (const enabled of [0, 1]) {
        const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
#DEFINE Logging = ${enabled};
DCL Status FIXED, LogOnly FIXED INIT(0), Discarded FIXED;
DCL Output FIXED GLOBAL;
Main: TASK MAIN;
    Status = 1;
    Discarded = 2;
#IF Logging;
    Output = Status + LogOnly;
#FIN;
END;
MODEND;`;
        const result = await new Validator(logger).analyze(
            { uri: 'file:///configuration-usage.P', getText: () => text } as Parameters<Validator['analyze']>[0],
            defaultSettings, { resolveInclude() { return null; } });
        assert.equal(result.hasErrors(), false, [...result.problems].map(p => p.message).join('\n'));
        const semantic = result.rootAnalysis.semanticContext!;
        const usage = (name: string) => semantic.symbolUsages.all.find(u => u.declaration.value === name)!;
        assert.deepEqual(usage('Status').accesses.map(a => a.kind), enabled
            ? [SymbolAccessKind.Write, SymbolAccessKind.Read] : [SymbolAccessKind.Write]);
        assert.equal(usage('Status').unused, false);
        assert.equal(usage('LogOnly').unused, !enabled);
        assert.equal(usage('Logging').read, false);
        assert.equal(usage('Logging').unused, false);
        assert.deepEqual(usage('Logging').accesses.map(a => a.kind), [SymbolAccessKind.CompilerConstantValue]);
        const warnings = semantic.diagnostics.filter(d => d.code === SemanticDiagnosticCode.WrittenButNeverRead
            || d.code === SemanticDiagnosticCode.UnusedSymbol);
        const names = (code: SemanticDiagnosticCode) => warnings.filter(d => d.code === code)
            .map(d => d.message.match(/'([^']+)'/)?.[1]).sort();
        assert.deepEqual(names(SemanticDiagnosticCode.WrittenButNeverRead), enabled
            ? ['Discarded'] : ['Discarded', 'Status']);
        assert.deepEqual(names(SemanticDiagnosticCode.UnusedSymbol), enabled ? [] : ['LogOnly']);
        for (const warning of warnings) {
            assert.ok([...result.problems].some(p => p.message === warning.message));
        }
    }
});

test('a rejected operator retains uses without claiming successful parameter accesses', () => {
    const r=analyze(`TYPE Pair STRUCT[Value FIXED];
        OPERATOR +(A INV Pair IDENT,B FIXED IDENT) RETURNS(Pair); RETURN(A); END;
        OPERATOR +(A INV Pair IDENT,B FIXED) RETURNS(Pair); RETURN(A); END;
        DCL X Pair, N INV FIXED INIT(1), Y Pair GLOBAL;
        Main: TASK MAIN; Y=X+N; END;`);
    assert.deepEqual(r.syntax,[]);
    assert.deepEqual(r.semantic.diagnostics.map(d=>d.code),[SemanticDiagnosticCode.InvalidIdentificationArgument]);
    assert.equal(r.semantic.operators.bindings.size,1);
    for(const name of ['X','N']) {
        const usage=r.result.usages.all.find(u=>u.declaration.value===name)!;
        assert.deepEqual(usage.accesses.map(a=>a.kind),[SymbolAccessKind.Unknown]);
        assert.equal(usage.unused,false);
    }
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DiagnosticSeverity, DiagnosticTag, type Diagnostic } from 'vscode-languageserver/node';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Validator } from '../../validation/validator';
import { defaultSettings } from '../../settings/pearlSettings';
import { PreprocDiagnosticCode } from '../../preproc/preprocDiagnosticCode';
import { SemanticDiagnosticCode } from '../../semantic/semanticDiagnostic';
import { mapDiagnostics } from '../diagnosticMapper';
import { DiagnosticPublicationManager } from '../diagnosticPublicationManager';
import type { DocumentRegistry } from '../../utility/documentRegistry';
import type { Logger } from '../../utility/logging/logger';
import type { WorkspaceManager } from '../../utility/workspace';

const unitUri = 'file:///tests/TEST.P';
const includeUri = 'file:///tests/testinc.h';
const root = `P=MPC603;
SC=2000;
MODULE M;
PROBLEM;
#include "testinc.h"
#include "testinc.h"
Main: PROC;
    DCL L FIXED;
    L := ExtVar;
END;
MODEND;`;
const header = `#ifndef TESTINC_H
#define TESTINC_H
DCL ExtVar FIXED;
#endif`;
const quiet: Logger = { info() {}, warn() {}, error() {} };

test('real semantic warning is scoped to the first executed include guard', async () => {
    const docs = new Map([
        [unitUri, TextDocument.create(unitUri, 'pearl', 1, root)],
        [includeUri, TextDocument.create(includeUri, 'pearl', 1, header)]
    ]);
    const registry = {
        get: (uri: string) => docs.get(uri) ?? null,
        resolveInclude: (_uri: string, name: string) =>
            name === 'testinc.h' ? docs.get(includeUri) ?? null : null
    } as unknown as DocumentRegistry;
    const validator = new Validator({} as WorkspaceManager, registry, quiet);
    const original = await validator.analyze(docs.get(unitUri)!, defaultSettings);
    const result = decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    const occurrences = result.includeOccurrences.filter(o => o.sourceUri === includeUri)
        .sort((a, b) => a.expandedSpan.start - b.expandedSpan.start);
    assert.equal(occurrences.length, 2);

    const warning = result.problems.toArray().find(problem =>
        problem.message === "Variable 'ExtVar' is read but never written.");
    assert.ok(warning, 'Missing read-but-never-written warning');
    assert.equal(warning.includeOccurrenceId, occurrences[0]!.id);
    assert.equal(warning.code, SemanticDiagnosticCode.ReadButNeverWritten);

    const mapped = mapDiagnostics(result.problems, registry);
    assert.equal(mapped.get(includeUri)?.find(d => d.message === warning.message)?.code,
        SemanticDiagnosticCode.ReadButNeverWritten);
    const messages: Array<{ uri: string; messages: string[] }> = [];
    const latest = new Map<string, Diagnostic[]>();
    const publisher = new DiagnosticPublicationManager((uri, diagnostics) => {
        messages.push({ uri, messages: diagnostics.map(d => d.message) });
        latest.set(uri, diagnostics);
    });
    publisher.publish(unitUri, mapped,
        [...result.files.keys(), ...(result.includedSourceUris ?? [])],
        result.includeOccurrences);
    // Project-wide diagnostics are available immediately without a CodeLens
    // choice, with provenance visible in the message.
    assert.ok(messages.some(item => item.uri === includeUri &&
        item.messages.some(message => message.includes(warning.message))));

    assert.equal(latest.get(includeUri)?.find(d => d.message.includes(warning.message))?.code,
        SemanticDiagnosticCode.ReadButNeverWritten);
    assert.equal(publisher.selectContext(includeUri, unitUri, occurrences[0]!.id), true);
    assert.deepEqual(messages.at(-1), { uri: includeUri, messages: [warning.message] });
    assert.equal(latest.get(includeUri)?.[0]?.code, SemanticDiagnosticCode.ReadButNeverWritten);
    assert.equal('includeOccurrenceId' in latest.get(includeUri)![0]!, false);
    assert.equal(publisher.selectContext(includeUri, unitUri, occurrences[1]!.id), true);
    // The inactive-region hint is expected; the semantic warning is not.
    assert.equal(messages.at(-1)?.uri, includeUri);
    assert.ok(messages.at(-1)?.messages.includes('Inactive code (preprocessor).'));
    assert.ok(latest.get(includeUri)?.some(d => d.code === PreprocDiagnosticCode.InactiveCode));
    assert.ok(!messages.at(-1)?.messages.includes(warning.message));
});

test('real compiler syntax/semantic errors in a guarded include are visible without editor selection', async () => {
    // This fixture does not open an editor for the included header. The
    // translation-unit analysis alone must make the header error visible.
    const badHeader = `#ifndef TESTINC_H
#define TESTINC_H
DCL Bad FIXED;
DCL Bad FIXED;
#endif`;
    const main = `P=MPC603;
SC=2000;
MODULE M;
PROBLEM;
#include "testinc.h"
#include "testinc.h"
MODEND;`;
    const docs = new Map([
        [unitUri, TextDocument.create(unitUri, 'pearl', 1, main)],
        [includeUri, TextDocument.create(includeUri, 'pearl', 0, badHeader)]
    ]);
    const registry = {
        get: (uri: string) => docs.get(uri) ?? null,
        resolveInclude: (_uri: string, name: string) =>
            name === 'testinc.h' ? docs.get(includeUri) ?? null : null
    } as unknown as DocumentRegistry;
    const original = await new Validator({} as WorkspaceManager, registry, quiet)
        .analyze(docs.get(unitUri)!, defaultSettings);
    const result = decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    const diagnostics = mapDiagnostics(result.problems, registry);
    const expected = diagnostics.get(includeUri)?.filter(item => item.severity === 1) ?? [];
    assert.ok(expected.length >= 1, 'Expected a compiler error in the header');
    assert.ok(expected.some(d => d.code === SemanticDiagnosticCode.DuplicateDeclaration));
    const sent: Array<{ uri: string; diagnostics: Diagnostic[] }> = [];
    const publisher = new DiagnosticPublicationManager((uri, items) => {
        sent.push({ uri, diagnostics: items });
    });
    publisher.publish(unitUri, diagnostics,
        [...result.files.keys(), ...(result.includedSourceUris ?? [])],
        result.includeOccurrences);
    const published = sent.filter(item => item.uri === includeUri).at(-1);
    assert.ok(published, 'Header errors should be published without CodeLens');
    for (const error of expected) {
        assert.ok(published.diagnostics.some(d => d.message.includes(error.message)
            && d.code === error.code));
    }
});

test('internal inactive hints survive transport and follow the selected include execution', async () => {
    const main = `P=MPC603; SC=2000; MODULE M; PROBLEM;
P: PROC;
DCL Flag INV FIXED INIT(0);
#include "testinc.h"
END;
Q: PROC;
DCL Flag INV FIXED INIT(1);
#INCLUDE testinc.h;
END;
MODEND;`;
    const shared = '#IF Flag;\nDCL Left FIXED;\n#ELSE;\nDCL Right FIXED;\n#FIN;\n!:Flag DCL Extra FIXED;\n';
    const docs = new Map([
        [unitUri, TextDocument.create(unitUri, 'pearl', 1, main)],
        [includeUri, TextDocument.create(includeUri, 'pearl', 1, shared)]
    ]);
    const registry = {
        get: (uri: string) => docs.get(uri) ?? null,
        resolveInclude: (_uri: string, name: string) => name === 'testinc.h' ? docs.get(includeUri) ?? null : null
    } as unknown as DocumentRegistry;
    const original = await new Validator(quiet).analyze(docs.get(unitUri)!, defaultSettings, registry);
    const result = decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    const occurrences = result.includeOccurrences.filter(o => o.sourceUri === includeUri);
    assert.equal(occurrences.length, 2);
    const mapped = mapDiagnostics(result.problems, registry);
    const isInactive = (d: Diagnostic) => d.message === 'Inactive code (compiler).';
    const latest = new Map<string, Diagnostic[]>();
    const publisher = new DiagnosticPublicationManager((uri, items) => latest.set(uri, items));
    const publish = () => publisher.publish(unitUri, mapped, result.includedSourceUris, result.includeOccurrences);
    publish();
    assert.equal((latest.get(includeUri) ?? []).filter(isInactive).length, 0);
    for (const [index, occurrence] of occurrences.entries()) {
        assert.equal(publisher.selectContext(includeUri, unitUri, occurrence.id), true);
        const hints = latest.get(includeUri)!.filter(isInactive);
        assert.deepEqual(hints.map(h => docs.get(includeUri)!.getText(h.range).trim()),
            index === 0 ? ['DCL Left FIXED;', 'DCL Extra FIXED;'] : ['DCL Right FIXED;']);
        for (const hint of hints) {
            assert.equal(hint.code, PreprocDiagnosticCode.InactiveCompilerCode);
            assert.equal(hint.severity, DiagnosticSeverity.Hint);
            assert.deepEqual(hint.tags, [DiagnosticTag.Unnecessary]);
            assert.equal('includeOccurrenceId' in hint, false);
        }
        publish();
        assert.deepEqual(latest.get(includeUri)!.filter(isInactive), hints);
    }
    publisher.removeUnit(unitUri);
    assert.deepEqual(latest.get(includeUri), []);
});

test('external and internal inactive hints coexist for a root document and clear after reanalysis', async () => {
    const text = `P=MPC603; SC=2000; MODULE M; PROBLEM;
#ifdef External
DCL ExternalDead FIXED;
#endif
#IF Internal;
DCL Live FIXED;
#ELSE;
DCL Dead FIXED;
#FIN;
!:Internal DCL Extra FIXED;
MODEND;`;
    const makeDoc = (value: number) => TextDocument.create(unitUri, 'pearl', value + 1,
        text.replace('PROBLEM;', `PROBLEM;\n#DEFINE Internal = ${value};`));
    let doc = makeDoc(0);
    const registry = {get: (uri: string) => uri === unitUri ? doc : null, resolveInclude: () => null} as unknown as DocumentRegistry;
    const latest = new Map<string, Diagnostic[]>();
    const publisher = new DiagnosticPublicationManager((uri, items) => latest.set(uri, items));
    const analyze = async () => {
        const result = await new Validator(quiet).analyze(doc, defaultSettings, registry);
        publisher.publish(unitUri, mapDiagnostics(result.problems, registry), result.includedSourceUris, result.includeOccurrences);
        return latest.get(unitUri)!.filter(d => d.severity === DiagnosticSeverity.Hint && d.tags?.includes(DiagnosticTag.Unnecessary))
            .map(d => doc.getText(d.range).trim());
    };
    assert.deepEqual(await analyze(), ['DCL ExternalDead FIXED;', 'DCL Live FIXED;', 'DCL Extra FIXED;']);
    doc = makeDoc(1);
    assert.deepEqual(await analyze(), ['DCL ExternalDead FIXED;', 'DCL Dead FIXED;']);
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DiagnosticSeverity, DiagnosticTag, type Diagnostic } from 'vscode-languageserver/node';
import { SemanticDiagnosticCode } from '../../semantic/semanticDiagnostic';
import { ParserDiagnosticCode } from '../../parser/parserDiagnosticCode';
import { PreprocDiagnosticCode } from '../../preproc/preprocDiagnosticCode';
import { includeOccurrenceId, type IncludeOccurrence } from '../../preproc/includeOccurrence';
import { DiagnosticSuppressionPolicy, type DiagnosticSuppressionRule } from '../diagnosticSuppressionPolicy';
import { DiagnosticPublicationManager } from '../diagnosticPublicationManager';
import { unusedDiagnosticSite, type CrossUnitUnusedFact } from '../crossUnitUnusedFacts';
import type { MappedDiagnostic } from '../diagnosticMapper';

const a = 'file:///project/A.P';
const b = 'file:///project/B.P';
const header = 'file:///project/API.H';
const nested = 'file:///project/Nested.H';
const code = SemanticDiagnosticCode.UnusedSymbol;
const rule = { code, sourceUri: header };
const context = { sourceUri: header, unitUri: a };

function warning(overrides: Partial<MappedDiagnostic> = {}): MappedDiagnostic {
    return {
        range: { start: { line: 4, character: 2 }, end: { line: 4, character: 6 } },
        message: 'Unused symbol', code, severity: DiagnosticSeverity.Warning,
        tags: [DiagnosticTag.Unnecessary], ...overrides
    };
}

function policy(...rules: DiagnosticSuppressionRule[]): DiagnosticSuppressionPolicy {
    return new DiagnosticSuppressionPolicy(rules);
}

function fixture() {
    const latest = new Map<string, Diagnostic[]>();
    const sent: string[] = [];
    const publisher = new DiagnosticPublicationManager((uri, diagnostics) => {
        latest.set(uri, diagnostics);
        sent.push(uri);
    });
    return { publisher, latest, sent };
}

function occurrences(unitUri = a): IncludeOccurrence[] {
    return [10, 20].map((directiveOffset, index) => {
        const sites = [{ includingUri: unitUri, directiveOffset, includedUri: header }];
        return { id: includeOccurrenceId(sites), sourceUri: header, sites,
            expandedSpan: { start: index * 100, end: index * 100 + 50 } };
    });
}

test('policy matches exact known code, physical primary URI and warning severity only', () => {
    const p = policy(rule);
    assert.equal(p.suppresses(context, warning()), true);
    for (const severity of [DiagnosticSeverity.Error, DiagnosticSeverity.Information, DiagnosticSeverity.Hint]) {
        assert.equal(p.suppresses(context, warning({ severity })), false);
    }
    const { code: _code, ...uncoded } = warning();
    assert.equal(p.suppresses(context, uncoded), false);
    assert.equal(p.suppresses(context, warning({ code: 123 })), false);
    assert.equal(p.suppresses(context, warning({ code: SemanticDiagnosticCode.WrittenButNeverRead })), false);
    assert.equal(p.suppresses({ sourceUri: nested, unitUri: a }, warning({ relatedInformation: [{
        location: { uri: header, range: warning().range }, message: 'Related header' }] })), false);
    assert.equal(p.suppresses({ sourceUri: a, unitUri: a }, warning()), false);
    assert.equal(p.suppresses({ sourceUri: header, unitUri: b }, warning()), true);
});

test('invalid normalized rules are reported and never broaden valid rules', () => {
    const invalid: DiagnosticSuppressionRule[] = [
        { ...rule, code: 'semantic.*' }, { ...rule, code: 'semantic.unknown' },
        { ...rule, sourceUri: '' }, { ...rule, unitUri: '' },
        { ...rule, occurrenceId: 'without-unit' }, { ...rule, unitUri: a, occurrenceId: null },
        { ...rule, range: { start: { line: 3, character: 0 }, end: { line: 2, character: 0 } } },
        { ...rule, range: { start: { line: -1, character: 0 }, end: { line: 2, character: 0 } } }
    ];
    const valid = { ...rule, code: PreprocDiagnosticCode.UnusedMacro };
    const p = policy(...invalid, valid);
    assert.deepEqual(p.rejectedRules.map(r => r.reason), [
        'unknown-code', 'unknown-code', 'invalid-source', 'invalid-unit',
        'invalid-occurrence', 'invalid-occurrence', 'invalid-range', 'invalid-range'
    ]);
    assert.equal(p.suppresses(context, warning()), false);
    assert.equal(p.suppresses(context, warning({ code: 'semantic.unknown' })), false);
    assert.equal(p.suppresses(context, warning({ code: valid.code })), true);
});

test('range uses the primary start and half-open bounds; policy owns a snapshot', () => {
    const range = { start: { line: 4, character: 2 }, end: { line: 5, character: 0 } };
    const input = { ...rule, range };
    const p = policy(input);
    range.start.line = 99;
    input.sourceUri = nested;
    assert.equal(p.suppresses(context, warning()), true);
    assert.equal(p.suppresses(context, warning({ range: { start: { line: 4, character: 1 }, end: { line: 4, character: 4 } } })), false);
    assert.equal(p.suppresses(context, warning({ range: { start: { line: 5, character: 0 }, end: { line: 5, character: 0 } } })), false);
    assert.equal(p.suppresses(context, warning({ range: { start: { line: 4, character: 3 }, end: { line: 6, character: 0 } } })), true);
});

test('execution rules require exact unit and occurrence; unscoped include does not match', () => {
    const [first, second] = occurrences();
    const p = policy({ ...rule, unitUri: a, occurrenceId: first!.id });
    assert.equal(p.suppresses(context, warning({ includeOccurrenceId: first!.id })), true);
    assert.equal(p.suppresses(context, warning({ includeOccurrenceId: second!.id })), false);
    assert.equal(p.suppresses(context, warning()), false);
    assert.equal(p.suppresses({ ...context, unitUri: b }, warning({ includeOccurrenceId: first!.id })), false);
    const root = policy({ code, sourceUri: a, unitUri: a, occurrenceId: null });
    assert.equal(root.suppresses({ sourceUri: a, unitUri: a }, warning()), true);
    assert.equal(root.suppresses({ sourceUri: a, unitUri: b }, warning()), false);
    assert.equal(root.suppresses({ sourceUri: a, unitUri: a }, warning({ includeOccurrenceId: first!.id })), false);
});

test('selected unused warning becomes Hint with same code, range and tag; untagged warning disappears', () => {
    const { publisher, latest } = fixture();
    const original = warning();
    const untagged: MappedDiagnostic = { range: original.range, message: 'Superfluous semicolon',
        severity: DiagnosticSeverity.Warning, code: ParserDiagnosticCode.SuperfluousSemicolon };
    const other = warning({ code: SemanticDiagnosticCode.WrittenButNeverRead });
    const error = warning({ message: 'Error', severity: DiagnosticSeverity.Error });
    const info = warning({ message: 'Information', severity: DiagnosticSeverity.Information });
    const hint = warning({ severity: DiagnosticSeverity.Hint, code: PreprocDiagnosticCode.InactiveCode });
    const originalCopy = structuredClone(original);
    publisher.publish(a, new Map([[header, [original, untagged, other, error, info, hint]], [a, [original]], [nested, [original]]]));
    publisher.setSuppressionPolicy(policy(rule, { ...rule, code: ParserDiagnosticCode.SuperfluousSemicolon }, { ...rule, code: PreprocDiagnosticCode.InactiveCode }));
    const { tags: _tags, ...projectError } = error;
    assert.deepEqual(latest.get(header), [
        projectError, { ...original, severity: DiagnosticSeverity.Hint }, other, info, hint
    ]);
    assert.deepEqual(latest.get(a), [original]);
    assert.deepEqual(latest.get(nested), [original]);
    assert.deepEqual(original, originalCopy);
    publisher.setSuppressionPolicy(policy());
    assert.ok(latest.get(header)?.some(d => d.message === original.message && d.code === code
        && d.severity === DiagnosticSeverity.Warning));
    assert.ok(latest.get(header)?.some(d => d.code === untagged.code));
});

test('overview counts only unsuppressed contributions and does not create dimming hints', () => {
    const { publisher, latest } = fixture();
    const w = warning();
    publisher.publish(a, new Map([[header, [w]]]));
    publisher.publish(b, new Map([[header, [w]]]));
    publisher.setSuppressionPolicy(policy({ ...rule, unitUri: a }));
    const overview = latest.get(header)!;
    assert.equal(overview.length, 1);
    assert.equal(overview[0]!.severity, DiagnosticSeverity.Warning);
    assert.equal(overview[0]!.tags, undefined);
    assert.equal(overview[0]!.message, 'Unused symbol (1 context)');
    assert.equal(overview[0]!.relatedInformation?.[0]?.message, 'Affected contexts: B.P');
    publisher.selectContext(header, a);
    assert.deepEqual(latest.get(header), [{ ...w, severity: DiagnosticSeverity.Hint }]);
    publisher.selectContext(header, b);
    assert.deepEqual(latest.get(header), [w]);
    publisher.removeUnit(b);
    assert.deepEqual(latest.get(header), [{ ...w, severity: DiagnosticSeverity.Hint }]);
    publisher.removeUnit(a);
    assert.deepEqual(latest.get(header), []);
});

test('committed source policies are occurrence-scoped and replaced atomically with unit result', () => {
    const { publisher, latest } = fixture();
    const [first, second] = occurrences();
    const w = warning();
    const scoped = [{ ...w, includeOccurrenceId: first!.id }, { ...w, includeOccurrenceId: second!.id }];
    const data = new Map([[header, scoped]]);
    publisher.publish(a, data, [header], [first!, second!], [], policy({ ...rule, unitUri: a, occurrenceId: first!.id }));
    assert.equal(latest.get(header)?.[0]?.relatedInformation?.[0]?.message, 'Affected contexts: A.P, Include 2');
    publisher.selectContext(header, a, first!.id);
    assert.deepEqual(latest.get(header), [{ ...w, severity: DiagnosticSeverity.Hint }]);
    publisher.selectContext(header, a, second!.id);
    assert.deepEqual(latest.get(header), [w]);
    publisher.selectContext(header, a, first!.id);
    publisher.publish(a, data, [header], [first!, second!]);
    assert.deepEqual(latest.get(header), [w]);
});

test('project rules and committed source rules are additive; removal of project rules leaves source rules', () => {
    const { publisher, latest } = fixture();
    const w = warning();
    const macro = warning({ code: PreprocDiagnosticCode.UnusedMacro });
    publisher.publish(a, new Map([[header, [w, macro]]]), [header], [], [], policy(rule));
    publisher.setSuppressionPolicy(policy({ ...rule, code: PreprocDiagnosticCode.UnusedMacro }));
    assert.deepEqual(latest.get(header), [w, macro].map(d => ({ ...d, severity: DiagnosticSeverity.Hint })));
    publisher.setSuppressionPolicy(policy());
    assert.deepEqual(latest.get(header), [{ ...w, severity: DiagnosticSeverity.Hint }, macro]);
});

test('cross-unit Used consolidation precedes replacement Hint and is reversible on unit removal', () => {
    const { publisher, latest } = fixture();
    const w = warning();
    const fact: CrossUnitUnusedFact = { sourceUri: header, identity: 'same physical symbol',
        diagnosticSite: unusedDiagnosticSite(header, code, w.range), used: false };
    publisher.setSuppressionPolicy(policy(rule));
    publisher.publish(a, new Map([[header, [w]]]), [header], [], [fact]);
    assert.deepEqual(latest.get(header), [{ ...w, severity: DiagnosticSeverity.Hint }]);
    publisher.publish(b, new Map(), [header], [], [{ ...fact, used: true }]);
    publisher.selectContext(header, a);
    assert.deepEqual(latest.get(header), []);
    publisher.removeUnit(b);
    assert.deepEqual(latest.get(header), [{ ...w, severity: DiagnosticSeverity.Hint }]);
});

test('both inactivity codes are context-only, other tagged hints are not classified as inactive', () => {
    const { publisher, latest } = fixture();
    const inactive = [PreprocDiagnosticCode.InactiveCode, PreprocDiagnosticCode.InactiveCompilerCode]
        .map(code => warning({ code, severity: DiagnosticSeverity.Hint }));
    const other = warning({ severity: DiagnosticSeverity.Hint });
    publisher.publish(a, new Map([[header, [...inactive, other]]]));
    publisher.publish(b, new Map(), [header]);
    publisher.setSuppressionPolicy(policy(rule, ...inactive.map(d => ({ ...rule, code: String(d.code) }))));
    assert.equal(latest.get(header)?.length, 1);
    assert.equal(latest.get(header)?.[0]?.code, other.code);
    assert.equal(latest.get(header)?.[0]?.tags, undefined);
    publisher.selectContext(header, a);
    assert.deepEqual(latest.get(header), [...inactive, other]);
});

test('identical policy replacement avoids redundant publication', () => {
    const { publisher, sent } = fixture();
    publisher.publish(a, new Map([[header, [warning()]]]));
    publisher.setSuppressionPolicy(policy(rule));
    sent.length = 0;
    publisher.setSuppressionPolicy(policy(rule));
    assert.deepEqual(sent, []);
});

test('real API analysis and transported usages survive suppression and restoration', async () => {
    const { TextDocument } = await import('vscode-languageserver-textdocument');
    const { Validator } = await import('../../validation/validator');
    const { defaultSettings } = await import('../../settings/pearlSettings');
    const { encodeAnalysisResult, decodeAnalysisResult } = await import('../../utility/transport/analysisResultTransport');
    const { mapDiagnostics } = await import('../diagnosticMapper');
    const { collectCrossUnitUnusedFacts } = await import('../crossUnitUnusedFacts');
    const { createDocumentHighlights } = await import('../createDocumentHighlights');
    const main = `MODULE M;
PROBLEM;
#include "API.H"
Main: PROC;
    DCL Local FIXED;
    Local := UsedApi;
END;
MODEND;`;
    const api = `DCL UnusedApi INV FIXED INIT(1);
DCL UsedApi INV FIXED INIT(2);`;
    const docs = new Map([[a, TextDocument.create(a, 'pearl', 1, main)],
        [header, TextDocument.create(header, 'pearl', 1, api)]]);
    const registry = {
        get: (uri: string) => docs.get(uri) ?? null,
        resolveInclude: (_uri: string, name: string) => name === 'API.H' ? docs.get(header) ?? null : null
    } as unknown as import('../../utility/documentRegistry').DocumentRegistry;
    const validator = new Validator({} as import('../../utility/workspace').WorkspaceManager,
        registry, { info() {}, warn() {}, error() {} });
    const result = decodeAnalysisResult(structuredClone(encodeAnalysisResult(
        await validator.analyze(docs.get(a)!, defaultSettings))));
    const mapped = mapDiagnostics(result.problems, registry);
    const warning = mapped.get(header)?.find(d => d.code === code && d.message.includes('UnusedApi'));
    assert.ok(warning);
    assert.equal(warning.severity, DiagnosticSeverity.Warning);
    const usages = result.rootAnalysis.semanticContext!.symbolUsages.all;
    const unused = usages.find(u => u.declaration.value === 'UnusedApi');
    const used = usages.find(u => u.declaration.value === 'UsedApi');
    assert.equal(unused?.unused, true);
    assert.equal(used?.unused, false);
    const highlights = () => createDocumentHighlights(result.rootAnalysis, header, warning.range.start, registry);
    const originalHighlights = highlights();
    assert.ok(originalHighlights.length > 0);
    const before = structuredClone(encodeAnalysisResult(result));
    const { publisher, latest } = fixture();
    publisher.publish(a, mapped, result.includedSourceUris, result.includeOccurrences,
        collectCrossUnitUnusedFacts(result, registry));
    const originalHeader = latest.get(header);
    const originalRoot = latest.get(a);
    publisher.setSuppressionPolicy(policy(rule));
    const replacement = latest.get(header)?.find(d => d.code === code);
    assert.equal(replacement?.severity, DiagnosticSeverity.Hint);
    assert.deepEqual(replacement?.range, warning.range);
    assert.ok(replacement?.tags?.includes(DiagnosticTag.Unnecessary));
    assert.deepEqual(latest.get(a), originalRoot);
    assert.deepEqual(highlights(), originalHighlights);
    assert.deepEqual(encodeAnalysisResult(result), before);
    publisher.setSuppressionPolicy(policy());
    assert.deepEqual(latest.get(header), originalHeader);
});

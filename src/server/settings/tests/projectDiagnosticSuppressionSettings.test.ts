// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as path from 'node:path';
import { DiagnosticSeverity, DiagnosticTag, type Diagnostic } from 'vscode-languageserver/node';
import { uriFromFilePath } from '../../utility/uriUtils';
import { SemanticDiagnosticCode } from '../../semantic/semanticDiagnostic';
import { PreprocDiagnosticCode } from '../../preproc/preprocDiagnosticCode';
import { DiagnosticPublicationManager } from '../../lsp/diagnosticPublicationManager';
import { parseProjectDiagnosticSuppression, ProjectDiagnosticSuppressionController, ProjectDiagnosticSuppressionSettings } from '../projectDiagnosticSuppressionSettings';
import { isDiagnosticSuppressionConfigurationOnly, diagnosticSuppressionConfigurationSection, disableUnusedSymbolConfigurationSection, disableCharTruncationConfigurationSection, diagnosticSuppressionConfigurationSections } from '../../../shared/diagnosticSuppressionConfigurationProtocol';
import { SettingsManager } from '../settingsManager';
import { DiagnosticSuppressionPolicy } from '../../lsp/diagnosticSuppressionPolicy';
import type { Connection, InitializeParams } from 'vscode-languageserver/node';

const root = path.resolve('project');
const second = path.resolve('project2');
const nested = path.join(root, 'Nested');
const uri = (relative: string, base = root) => uriFromFilePath(path.join(base, relative));
const code = SemanticDiagnosticCode.UnusedSymbol;
const macro = PreprocDiagnosticCode.UnusedMacro;
const rules = (value: unknown) => parseProjectDiagnosticSuppression(value).rules;
const header = uri('Include/API/Api.H');
const unit = uri('Main.P');
const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } };
const warning = { range, message: 'unused', code, severity: DiagnosticSeverity.Warning, tags: [DiagnosticTag.Unnecessary] };

test('relative globstar, single segment wildcards, literal punctuation and case', () => {
    const settings = new ProjectDiagnosticSuppressionSettings([{ root, rules: rules([
        { files: ['Include/API/**'], codes: [code] },
        { files: ['Include/**/a?.H', 'literal+name.H'], codes: [macro] }
    ]) }]);
    const sources = [header, uri('Include/API/deep/A.H'), uri('Include/a1.H'), uri('Include/deep/ab.H'),
        uri('literal+name.H'), uri('Include/APIs/A.H'), uri('include/API/A.H'), uri('Include/abc.H'),
        uri('Include/API/A.H', second), uri('literalname.H')];
    assert.deepEqual(settings.rulesForSources(sources), [
        { sourceUri: sources[0], code }, { sourceUri: sources[1], code },
        { sourceUri: sources[2], code: macro }, { sourceUri: sources[3], code: macro },
        { sourceUri: sources[4], code: macro }
    ]);
});

test('single star does not cross directories and globstar may match zero directories', () => {
    const settings = new ProjectDiagnosticSuppressionSettings([{ root, rules: rules([
        { files: ['Include/*.H', '**/exact.INC'], codes: [code] }
    ]) }]);
    const sources = [uri('Include/A.H'), uri('Include/deep/B.H'), uri('exact.INC'), uri('a/b/exact.INC')];
    assert.deepEqual(settings.rulesForSources(sources).map(r => r.sourceUri), [sources[0], sources[2], sources[3]]);
});

test('deepest physical workspace owns each file; external and sibling folders cannot inherit rules', () => {
    const settings = new ProjectDiagnosticSuppressionSettings([
        { root, rules: rules([{ codes: [code] }]) },
        { root: nested, rules: rules([{ files: ['**/*.H'], codes: [macro] }]) },
        { root: second, rules: [] }
    ]);
    const sources = [header, uri('N.H', nested), uri('N.P', nested), uri('A.H', second), uri('../external/A.H'), 'untitled:test'];
    assert.deepEqual(settings.rulesForSources(sources), [{ sourceUri: header, code }, { sourceUri: sources[1], code: macro }]);
});

test('without workspace only rules without files apply, and duplicate matches are deduplicated', () => {
    const settings = new ProjectDiagnosticSuppressionSettings([{ rules: rules([
        { codes: [code, code] }, { codes: [code] }, { files: ['**'], codes: [macro] }
    ]) }]);
    assert.deepEqual(settings.rulesForSources([header, header, unit]), [{ sourceUri: header, code }, { sourceUri: unit, code }]);
});

test('invalid patterns never broaden a rule; unknown codes are reported individually', () => {
    const bad = ['', '/Include/**', '../**', 'a/../b', 'C:/Include/**', 'a\\b', 'a/**b', 'a//b', 'a/[ab]', 'a/{b,c}', './a'];
    const parsed = parseProjectDiagnosticSuppression([
        ...bad.map(files => ({ files: [files], codes: [code] })),
        { files: [], codes: [code] }, { files: null, codes: [code] }, { codes: [] },
        { codes: [code, 1] }, { codes: [code], file: ['**'] },
        { codes: [macro, 'semantic.*', 'not-known'] }, null
    ]);
    assert.equal(parsed.issues.length, bad.length + 8);
    const settings = new ProjectDiagnosticSuppressionSettings([{ root, rules: parsed.rules }]);
    assert.deepEqual(settings.rulesForSources([header]), [{ sourceUri: header, code: macro }]);
    assert.equal(parseProjectDiagnosticSuppression({ codes: [code] }).issues.length, 1);
});

test('settings apply to newly discovered headers before publication and refresh retained results', async () => {
    const latest = new Map<string, Diagnostic[]>();
    let sends = 0;
    const publisher = new DiagnosticPublicationManager((source, items) => { latest.set(source, items); sends++; });
    let value: unknown = [{ files: ['Include/API/**'], codes: [code] }];
    const issues: string[] = [];
    const controller = new ProjectDiagnosticSuppressionController(async () => value,
        () => publisher.getKnownSourceUris(), policy => publisher.setSuppressionPolicy(policy), issue => issues.push(issue));
    await controller.refresh([root]);
    controller.updateSources([unit, header]);
    publisher.publish(unit, new Map([[header, [warning]], [unit, [warning]]]), [header]);
    assert.equal(latest.get(header)?.[0]?.severity, DiagnosticSeverity.Hint);
    assert.equal(latest.get(unit)?.[0]?.severity, DiagnosticSeverity.Warning);
    const previousSends = sends;
    await controller.refresh([root]);
    assert.equal(sends, previousSends);
    value = [];
    await controller.refresh([root]);
    assert.equal(latest.get(header)?.[0]?.severity, DiagnosticSeverity.Warning);
    assert.equal(issues.length, 0);
    publisher.removeUnit(unit);
    controller.updateSources();
    assert.deepEqual(publisher.getKnownSourceUris(), []);
    assert.deepEqual(latest.get(header), []);
});

test('failed scope is empty and valid sibling stays effective', async () => {
    const issues: string[] = [];
    const publisher = new DiagnosticPublicationManager(() => {});
    const controller = new ProjectDiagnosticSuppressionController(async folder => {
        if (folder === uriFromFilePath(second)) throw new Error('unavailable');
        return [{ codes: [code] }];
    }, () => publisher.getKnownSourceUris(), policy => publisher.setSuppressionPolicy(policy), issue => issues.push(issue));
    await controller.refresh([root, second]);
    assert.equal(issues.length, 1);
    assert.match(issues[0]!, /unavailable/);
});

test('late settings response cannot overwrite a newer refresh or report stale errors', async () => {
    let complete!: (value: unknown) => void;
    const pending = new Promise<unknown>(resolve => { complete = resolve; });
    let calls = 0;
    let applies = 0;
    const issues: string[] = [];
    const controller = new ProjectDiagnosticSuppressionController(() => ++calls === 1 ? pending : Promise.resolve([]),
        () => [header], () => { applies++; }, issue => issues.push(issue));
    const old = controller.refresh([root]);
    await controller.refresh([root]);
    const count = applies;
    complete([{ codes: [code, 'unknown'] }]);
    await old;
    assert.equal(applies, count);
    assert.deepEqual(issues, []);
});

test('settings manager reads presentation section separately, scoped or unscoped', async () => {
    const requests: unknown[] = [];
    const connection = { workspace: { getConfiguration: async (request: unknown) => { requests.push(request); return []; } } };
    const manager = new SettingsManager(connection as unknown as Connection);
    manager.initialize({ capabilities: { workspace: { configuration: true } } } as InitializeParams);
    await manager.getDiagnosticSuppressionSettings(uriFromFilePath(root));
    await manager.getDiagnosticSuppressionSettings();
    await manager.getDisableUnusedSymbol(uriFromFilePath(root));
    await manager.getDisableUnusedSymbol();
    await manager.getDisableCharTruncation(uriFromFilePath(root));
    await manager.getDisableCharTruncation();
    assert.deepEqual(requests, [{ scopeUri: uriFromFilePath(root), section: diagnosticSuppressionConfigurationSection },
        { section: diagnosticSuppressionConfigurationSection }, { scopeUri: uriFromFilePath(root), section: disableUnusedSymbolConfigurationSection },
        { section: disableUnusedSymbolConfigurationSection }, { scopeUri: uriFromFilePath(root), section: disableCharTruncationConfigurationSection },
        { section: disableCharTruncationConfigurationSection }]);
    manager.initialize({ capabilities: {} } as InitializeParams);
    manager.handleConfigurationChange({ pearl: { diagnostics: { disableUnusedSymbol: true, disableCharTruncation: true, disable: [{ codes: [code] }] } } });
    assert.equal(await manager.getDisableUnusedSymbol(), true);
    assert.equal(await manager.getDisableCharTruncation(), true);
    assert.deepEqual(await manager.getDiagnosticSuppressionSettings(), [{ codes: [code] }]);
});

test('only the independent suppression registration uses the presentation notification', () => {
    assert.equal(isDiagnosticSuppressionConfigurationOnly([diagnosticSuppressionConfigurationSection]), true);
    assert.equal(isDiagnosticSuppressionConfigurationOnly([disableUnusedSymbolConfigurationSection]), true);
    assert.equal(isDiagnosticSuppressionConfigurationOnly([disableCharTruncationConfigurationSection]), true);
    assert.equal(isDiagnosticSuppressionConfigurationOnly(diagnosticSuppressionConfigurationSections), true);
    assert.equal(isDiagnosticSuppressionConfigurationOnly([diagnosticSuppressionConfigurationSection, disableUnusedSymbolConfigurationSection]), true);
    for (const sections of [undefined, [], ['pearl'], ['pearl.macros'], [diagnosticSuppressionConfigurationSection, 'pearl.macros']]) {
        assert.equal(isDiagnosticSuppressionConfigurationOnly(sections), false);
    }
});

test('workspace membership changes fail open until the new scope has loaded', async () => {
    let complete!: (value: unknown) => void;
    const pending = new Promise<unknown>(resolve => { complete = resolve; });
    let active = true;
    const source = uri('N.H', nested);
    const controller = new ProjectDiagnosticSuppressionController(folder => folder === uriFromFilePath(nested)
        ? pending : Promise.resolve([{ codes: [code] }]), () => [source], policy => {
        active = policy.suppresses({ sourceUri: source, unitUri: unit }, warning);
    }, () => {});
    await controller.refresh([root]);
    assert.equal(active, true);
    const change = controller.refresh([root, nested]);
    assert.equal(active, false);
    complete([]);
    await change;
    assert.equal(active, false);
    await controller.refresh([root]);
    assert.equal(active, true);
});

test('shutdown ignores pending configuration results', async () => {
    let complete!: (value: unknown) => void;
    const pending = new Promise<unknown>(resolve => { complete = resolve; });
    let applies = 0;
    const controller = new ProjectDiagnosticSuppressionController(() => pending, () => [header], () => { applies++; }, () => {});
    const refresh = controller.refresh([root]);
    controller.dispose();
    complete([{ codes: [code] }]);
    await refresh;
    controller.updateSources([header]);
    assert.equal(applies, 0);
});

test('configuration registration separates suppression and retains all other declared PEARL settings', () => {
    const registrations: { section: string | string[] }[] = [];
    const connection = { client: { register: (_type: unknown, options: { section: string | string[] }) => {
        registrations.push(options); return Promise.resolve();
    } } };
    const manager = new SettingsManager(connection as unknown as Connection);
    manager.initialize({ capabilities: { workspace: { configuration: true } } } as InitializeParams);
    manager.registerConfigurationListener();
    assert.deepEqual(registrations, [{ section: ['pearl.analysis.workerCount', 'pearl.maxNumberOfProblems',
        'pearl.trace.server', 'pearl.compilerFamily', 'pearl.macros',
        'pearl.translationUnits.discoveryDepth'] }, { section: [...diagnosticSuppressionConfigurationSections] }]);
});


test('disableUnusedSymbol is a scoped additive rule, preserving dimming and other warnings', async () => {
    const latest = new Map<string, Diagnostic[]>();
    const publisher = new DiagnosticPublicationManager((source, items) => latest.set(source, items));
    let disabled = true;
    const macroWarning = { ...warning, code: macro, message: 'unused macro' };
    const writeWarning = { ...warning, code: SemanticDiagnosticCode.WrittenButNeverRead, message: 'write only' };
    const error = { ...warning, severity: DiagnosticSeverity.Error, message: 'error' };
    const sibling = uri('Other.P', second);
    const external = uri('../external/A.H');
    const controller = new ProjectDiagnosticSuppressionController(async () => [],
        () => publisher.getKnownSourceUris(), policy => publisher.setSuppressionPolicy(policy), () => {},
        async folder => folder === uriFromFilePath(root) ? disabled : false);
    await controller.refresh([root, second]);
    controller.updateSources([unit, header, sibling, external]);
    publisher.publish(unit, new Map([[unit, [warning, macroWarning, writeWarning, error]], [header, [warning]], [external, [warning]]]), [header, external]);
    publisher.publish(sibling, new Map([[sibling, [warning]]]));
    assert.equal(latest.get(unit)?.find(d => d.message === 'unused')?.severity, DiagnosticSeverity.Hint);
    assert.deepEqual(latest.get(unit)?.find(d => d.message === 'unused')?.tags, [DiagnosticTag.Unnecessary]);
    for (const message of ['unused macro', 'write only']) assert.equal(latest.get(unit)?.find(d => d.message === message)?.severity, DiagnosticSeverity.Warning);
    assert.equal(latest.get(unit)?.find(d => d.message === 'error')?.severity, DiagnosticSeverity.Error);
    assert.equal(latest.get(header)?.[0]?.severity, DiagnosticSeverity.Hint);
    assert.equal(latest.get(sibling)?.[0]?.severity, DiagnosticSeverity.Warning);
    assert.equal(latest.get(external)?.[0]?.severity, DiagnosticSeverity.Warning);
    disabled = false;
    await controller.refresh([root, second]);
    assert.equal(latest.get(unit)?.find(d => d.message === 'unused')?.severity, DiagnosticSeverity.Warning);
});

test('explicit rules and disableUnusedSymbol are independent, including invalid values and failed reads', async () => {
    let raw: unknown = true;
    let fail = false;
    const issues: string[] = [];
    let policy = new DiagnosticSuppressionPolicy();
    const controller = new ProjectDiagnosticSuppressionController(async () => [{ codes: [macro] }],
        () => [header], p => { policy = p; }, issue => issues.push(issue),
        async () => { if (fail) throw new Error('unavailable'); return raw; });
    const context = { sourceUri: header, unitUri: unit };
    await controller.refresh([]);
    assert.equal(policy.suppresses(context, warning), true);
    assert.equal(policy.suppresses(context, { ...warning, code: macro }), true);
    raw = 'true';
    await controller.refresh([]);
    assert.equal(policy.suppresses(context, warning), false);
    assert.equal(policy.suppresses(context, { ...warning, code: macro }), true);
    assert.match(issues[0]!, /disableUnusedSymbol.*boolean/);
    fail = true;
    await controller.refresh([]);
    assert.match(issues[1]!, /disableUnusedSymbol.*unavailable/);
    assert.equal(policy.suppresses(context, { ...warning, code: macro }), true);
});

test('explicit true still applies when the suppression list is unavailable', async () => {
    const issues: string[] = [];
    let suppressed = false;
    const controller = new ProjectDiagnosticSuppressionController(async () => { throw new Error('unavailable'); },
        () => [header], policy => { suppressed = policy.suppresses({ sourceUri: header, unitUri: unit }, warning); },
        issue => issues.push(issue), async () => true);
    await controller.refresh([root]);
    assert.equal(suppressed, true);
    assert.match(issues[0]!, /diagnostics.disable.*unavailable/);
});


test('enabling the global warning does not override an explicit suppression rule', async () => {
    let disabled = true;
    let policy = new DiagnosticSuppressionPolicy();
    const controller = new ProjectDiagnosticSuppressionController(async () => [{ files: ['Include/**'], codes: [code] }],
        () => [header, unit], p => { policy = p; }, () => {}, async () => disabled);
    await controller.refresh([root]);
    assert.equal(policy.suppresses({ sourceUri: unit, unitUri: unit }, warning), true);
    disabled = false;
    await controller.refresh([root]);
    assert.equal(policy.suppresses({ sourceUri: unit, unitUri: unit }, warning), false);
    assert.equal(policy.suppresses({ sourceUri: header, unitUri: unit }, warning), true);
});


test('CHAR truncation switch uses the same physical scope and republication as unused symbols', async () => {
    const latest = new Map<string, Diagnostic[]>();
    const publisher = new DiagnosticPublicationManager((source, items) => latest.set(source, items));
    const truncation = SemanticDiagnosticCode.PossibleCharacterTruncation;
    const charWarning = { range, message: 'CHAR truncation', code: truncation, severity: DiagnosticSeverity.Warning };
    const error = { ...charWarning, message: 'error', severity: DiagnosticSeverity.Error };
    const external = uri('../external/A.H');
    const sibling = uri('Other.P', second);
    let disabled = true;
    const controller = new ProjectDiagnosticSuppressionController(async () => [],
        () => publisher.getKnownSourceUris(), policy => publisher.setSuppressionPolicy(policy), () => {},
        async folder => folder === uriFromFilePath(root) && disabled,
        async folder => folder === uriFromFilePath(root) && disabled);
    await controller.refresh([root, second]);
    controller.updateSources([unit, header, external, sibling]);
    publisher.publish(unit, new Map([[unit, [warning, charWarning, error]], [header, [charWarning]], [external, [charWarning]]]), [header, external]);
    publisher.publish(sibling, new Map([[sibling, [charWarning]]]));
    assert.deepEqual(latest.get(unit)?.map(d => [d.message, d.severity]), [['error', DiagnosticSeverity.Error], ['unused', DiagnosticSeverity.Hint]]);
    assert.deepEqual(latest.get(header) ?? [], []);
    assert.equal(latest.get(external)?.[0]?.severity, DiagnosticSeverity.Warning);
    assert.equal(latest.get(sibling)?.[0]?.severity, DiagnosticSeverity.Warning);
    disabled = false;
    await controller.refresh([root, second]);
    assert.equal(latest.get(unit)?.find(d => d.code === truncation && d.message !== 'error')?.severity, DiagnosticSeverity.Warning);
    assert.equal(latest.get(header)?.[0]?.severity, DiagnosticSeverity.Warning);
    assert.equal(latest.get(unit)?.find(d => d.code === code)?.severity, DiagnosticSeverity.Warning);
});

test('all three settings are additive and failures do not suppress unrelated warnings', async () => {
    const truncation = SemanticDiagnosticCode.PossibleCharacterTruncation;
    const charWarning = { ...warning, code: truncation };
    const context = { sourceUri: header, unitUri: unit };
    let policy = new DiagnosticSuppressionPolicy();
    let raw: unknown = true;
    let fail = false;
    const issues: string[] = [];
    const controller = new ProjectDiagnosticSuppressionController(async () => [{ codes: [macro, code] }],
        () => [header], p => { policy = p; }, issue => issues.push(issue), async () => false,
        async () => { if (fail) throw new Error('unavailable'); return raw; });
    await controller.refresh([]);
    assert.equal(policy.suppresses(context, charWarning), true);
    assert.equal(policy.suppresses(context, warning), true);
    raw = 'true';
    await controller.refresh([]);
    assert.equal(policy.suppresses(context, charWarning), false);
    assert.equal(policy.suppresses(context, warning), true);
    assert.match(issues[0]!, /disableCharTruncation.*boolean/);
    fail = true;
    await controller.refresh([]);
    assert.match(issues[1]!, /disableCharTruncation.*unavailable/);
    assert.equal(policy.suppresses(context, { ...warning, code: macro }), true);
});

test('default and legacy settings cannot activate suppression or enter analysis settings', async () => {
    const config = { maxNumberOfProblems: 100, traceServer: 'off', macros: {}, compilerFamily: 'powerpc',
        warnOnCharTruncation: false, warnUnusedSymbol: false,
        diagnostics: { suppress: [{ codes: [code] }] } };
    const connection = { workspace: { getConfiguration: async () => config } };
    const manager = new SettingsManager(connection as unknown as Connection);
    assert.equal(await manager.getDisableUnusedSymbol(), false);
    assert.equal(await manager.getDisableCharTruncation(), false);
    manager.handleConfigurationChange({ pearl: config });
    assert.equal(await manager.getDisableUnusedSymbol(), undefined);
    assert.equal(await manager.getDisableCharTruncation(), undefined);
    assert.equal(await manager.getDiagnosticSuppressionSettings(), undefined);
    const expected = { maxNumberOfProblems: 100, traceServer: 'off', macros: {}, compilerFamily: 'powerpc' };
    assert.deepEqual(await manager.getDocumentSettings(unit), expected);
    manager.initialize({ capabilities: { workspace: { configuration: true } } } as InitializeParams);
    assert.deepEqual(await manager.getDocumentSettings(unit), expected);
});

test('real compiler CHAR diagnostics survive transport and reappear without another analysis', async () => {
    const { TextDocument } = await import('vscode-languageserver-textdocument');
    const { Validator } = await import('../../validation/validator');
    const { defaultSettings } = await import('../pearlSettings');
    const { encodeAnalysisResult, decodeAnalysisResult } = await import('../../utility/transport/analysisResultTransport');
    const { mapDiagnostics } = await import('../../lsp/diagnosticMapper');
    const document = TextDocument.create(unit, 'pearl', 1, `P=MPC603; SC=2000; MODULE M; PROBLEM;
        R: PROC; DCL Short CHAR(3), Long CHAR(8); Short := Long; END;
        MODEND;`);
    const registry = { get: (source: string) => source === unit ? document : null,
        resolveInclude: () => null } as unknown as import('../../utility/documentRegistry').DocumentRegistry;
    const validator = new Validator({} as import('../../utility/workspace').WorkspaceManager,
        registry, { info() {}, warn() {}, error() {} });
    const result = decodeAnalysisResult(structuredClone(encodeAnalysisResult(await validator.analyze(document, defaultSettings))));
    const before = structuredClone(encodeAnalysisResult(result));
    const mapped = mapDiagnostics(result.problems, registry);
    const truncation = SemanticDiagnosticCode.PossibleCharacterTruncation;
    const expected = mapped.get(unit)?.find(d => d.code === truncation);
    assert.ok(expected);
    assert.equal(expected.severity, DiagnosticSeverity.Warning);
    let published: Diagnostic[] = [];
    const publisher = new DiagnosticPublicationManager((_uri, diagnostics) => { published = diagnostics; });
    let disabled = true;
    const controller = new ProjectDiagnosticSuppressionController(async () => [], () => publisher.getKnownSourceUris(),
        policy => publisher.setSuppressionPolicy(policy), () => {}, async () => false, async () => disabled);
    await controller.refresh([root]);
    controller.updateSources([unit]);
    publisher.publish(unit, mapped);
    assert.ok(!published.some(d => d.code === truncation));
    disabled = false;
    await controller.refresh([root]);
    const restored = published.find(d => d.code === truncation);
    assert.ok(restored);
    assert.deepEqual(restored.range, expected.range);
    assert.equal(restored.message, expected.message);
    assert.equal(restored.severity, expected.severity);
    assert.deepEqual(encodeAnalysisResult(result), before);
});

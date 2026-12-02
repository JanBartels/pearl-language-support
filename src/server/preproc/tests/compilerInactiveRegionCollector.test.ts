// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProblemTag } from '../../core/problemTag';
import { Severity } from '../../core/severity';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { ProblemCollection } from '../../core/problemCollection';
import { LexerTokenStream } from '../../lexer/lexerTokenStream';
import { LookaheadTokenStream } from '../../parser/lookaheadTokenStream';
import { FileSource } from '../../source/fileSource';
import { CompilerSource } from '../../source/compilerSource';
import { defaultSettings } from '../../settings/pearlSettings';
import { preprocessCompilerInput, runCompilerFirstPass } from '../../validation/compilerFirstPass';
import { Validator } from '../../validation/validator';
import { PreprocessorInactiveRegionCollector } from '../preprocessorInactiveRegionCollector';
import type { CompilerInactiveRegion } from '../compilerInactiveRegionCollector';

const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///project/main.P';
const header = 'P=MPC603; SC=2000; MODULE M; PROBLEM;\n';
function fixture(text: string, files: Record<string, string> = {}) {
    const root = new FileSource(uri, text);
    const resolver = { resolveInclude(from: string, path: string) {
        const body = files[path];
        return body === undefined ? null : { uri: new URL(path, from).href, getText: () => body };
    }};
    const problems = new ProblemCollection();
    const input = preprocessCompilerInput(root, defaultSettings, resolver, problems, logger);
    const pass = runCompilerFirstPass(input, defaultSettings, resolver, logger);
    return { root, resolver, input, pass, problems, regions: pass.compilerInactiveRegions };
}
function texts(regions: readonly CompilerInactiveRegion[]): string[] {
    return regions.map(r => r.location.source.getText(r.location.span).trim());
}
function assertDirect(regions: readonly CompilerInactiveRegion[]): void {
    for (const region of regions) {
        assert.equal(region.location.source.getText(region.location.span),
            region.lexicalLocation.source.getText(region.lexicalLocation.span));
        assert.ok(region.location.span.end > region.location.span.start);
    }
}

test('actual inactive scanner ranges do not include structural directive frames and respect CRLF and same-line tails', () => {
    const f = fixture(header + '#IF 0; DCL Dead FIXED;\r\n  #IF Unknown;\r\nDCL Nested FIXED;\r\n  #ELSE;\r\nDCL Other FIXED;\r\n  #FIN;\r\nDCL LastDead FIXED;\r\n  #ELSE; DCL Live FIXED;\r\n#FIN;\r\n#IF 1\r\nDCL Live2 FIXED;\r\n#ELSE\r\nDCL Dead2 FIXED;\r\n#FIN;\r\nMODEND;');
    assert.deepEqual([...f.problems, ...f.pass.lexicalProblems, ...f.pass.parserProblems].map(p => p.message), []);
    assert.deepEqual(texts(f.regions), ['DCL Dead FIXED;', 'DCL Nested FIXED;', 'DCL Other FIXED;', 'DCL LastDead FIXED;', 'DCL Dead2 FIXED;']);
    assert.ok(f.regions.every(r => r.kind === 'conditional' && r.location.source === f.root && r.includeOccurrenceId === undefined));
    assertDirect(f.regions);
    assert.equal(f.root.text[f.regions[0]!.location.span.start - 1], ';');
    assert.ok(f.root.getText(f.regions[0]!.location.span).includes('\r\n'));
});

test('EOF recovery records the remaining skipped text and empty conditional branches do not create regions', () => {
    const f = fixture(header + '#IF 0;\n\t #FIN;\n#IF 0\nDCL Dead FIXED;');
    assert.deepEqual(texts(f.regions), ['DCL Dead FIXED;']);
    assert.equal(f.regions[0]!.location.span.end, f.root.length);
    assert.ok([...f.pass.parserProblems].some(p => p.message.includes('Missing #FIN')));
});

test('lookahead at an inactive directive boundary records each skipped range only once', () => {
    const source = new FileSource(uri, 'ignored\n#ELSE; DCL Live FIXED;');
    let active = false;
    const forward = new LexerTokenStream(source, new ProblemCollection(), logger, {isActive: () => active});
    const stream = new LookaheadTokenStream(forward);
    assert.equal(stream.tokenText(stream.peek(100)), '#ELSE');
    assert.equal(stream.tokenText(stream.peek(1000)), '#ELSE');
    assert.equal(forward.inactiveConditionalLocations.length, 1);
    assert.equal(source.getText(forward.inactiveConditionalLocations[0]!.span), 'ignored\n');
    stream.next();
    assert.equal(stream.tokenText(stream.current()), ';');
    stream.next();
    active = true;
    assert.equal(stream.tokenText(stream.current()), 'DCL');
    assert.equal(forward.inactiveConditionalLocations.length, 1);
});

test('only disabled evaluated switch payloads are marked; a switch inside a skipped branch is conditional text', () => {
    const f = fixture(header + `#DEFINE On = 1;
#DEFINE Off = 0;
!:On DCL Live FIXED; !:Off DCL Dead FIXED;
!:Missing
!:Missing DCL Dead2 FIXED;
#IF 0;
!:On DCL Dead3 FIXED;
#FIN;
MODEND; !:Off EndTail`);
    assert.deepEqual(texts(f.regions), ['DCL Dead FIXED;', 'DCL Dead2 FIXED;', '!:On DCL Dead3 FIXED;', 'EndTail']);
    assert.deepEqual(f.regions.map(r => r.kind), ['switched-comment', 'switched-comment', 'conditional', 'switched-comment']);
    assert.equal(f.regions[0]!.location.span.start, f.root.text.indexOf('!:Off DCL') + '!:Off'.length);
    assertDirect(f.regions);
});

test('repeated includes in both phases distinguish inactive branches and switch payloads by execution identity', () => {
    const f = fixture(header + `P: PROC;
DCL Flag INV FIXED INIT(0);
#include "Shared.INC"
END;
Q: PROC;
DCL Flag INV FIXED INIT(1);
#INCLUDE Shared.INC;
END;
MODEND;`, {'Shared.INC': '#IF Flag;\nDCL Left FIXED;\n#ELSE;\nDCL Right FIXED;\n#FIN;\n!:Flag DCL Extra FIXED;\n'});
    assert.deepEqual([...f.problems, ...f.pass.lexicalProblems, ...f.pass.parserProblems].map(p => p.message), []);
    const occurrences = f.pass.metadata.includeOccurrences;
    assert.equal(occurrences.length, 2);
    assert.notEqual(occurrences[0]!.id, occurrences[1]!.id);
    assert.deepEqual(texts(f.regions), ['DCL Left FIXED;', 'DCL Extra FIXED;', 'DCL Right FIXED;']);
    assert.deepEqual(f.regions.map(r => r.includeOccurrenceId), [occurrences[0]!.id, occurrences[0]!.id, occurrences[1]!.id]);
    for (const region of f.regions) {
        const occurrence = occurrences.find(o => o.id === region.includeOccurrenceId)!;
        assert.equal(region.location.source, occurrence.source);
        assert.ok(region.lexicalLocation.span.start >= occurrence.expandedSpan.start);
        assert.ok(region.lexicalLocation.span.end <= occurrence.expandedSpan.end);
    }
    assertDirect(f.regions);
});

test('a skipped range crossing the end of an internal include is split into physical files and survives later insertions', () => {
    const f = fixture(header + `#INCLUDE Start.INC;
DCL DeadRoot FIXED;
#FIN;
#INCLUDE After.INC;
MODEND;`, {'Start.INC': '#IF 0;\nDCL DeadInc FIXED;', 'After.INC': 'DCL Live FIXED;'});
    assert.deepEqual([...f.problems, ...f.pass.lexicalProblems, ...f.pass.parserProblems].map(p => p.message), []);
    assert.ok(f.pass.source instanceof CompilerSource && f.pass.source.isSealed);
    assert.deepEqual(texts(f.regions), ['DCL DeadInc FIXED;', 'DCL DeadRoot FIXED;']);
    assert.equal(f.regions[0]!.location.source, f.pass.metadata.includeOccurrences[0]!.source);
    assert.equal(f.regions[0]!.includeOccurrenceId, f.pass.metadata.includeOccurrences[0]!.id);
    assert.equal(f.regions[1]!.location.source, f.root);
    assert.equal(f.regions[1]!.includeOccurrenceId, undefined);
    assertDirect(f.regions);
});

test('external directive gaps remain separate and fully inactive macro invocations are projected', () => {
    const f = fixture('#define DECL "DCL"\n' + header + `#IF 0;
DECL Dead FIXED;
#ifdef NEVER
DCL ExternalDead FIXED;
#endif
DCL AnotherDead FIXED;
#include "External.INC"
DCL RootDead FIXED;
#FIN;
MODEND;`, {'External.INC': 'DCL IncludeDead FIXED;\n'});
    const text = texts(f.regions);
    assert.deepEqual(text, ['DECL', 'Dead FIXED;', 'DCL AnotherDead FIXED;', 'DCL IncludeDead FIXED;', 'DCL RootDead FIXED;']);
    assert.equal(f.regions[0]!.lexicalLocation.source.getText(f.regions[0]!.lexicalLocation.span), 'DCL');
    assertDirect(f.regions.slice(1));
    assert.equal(f.regions.find(r => r.location.source.uri.endsWith('External.INC'))!.includeOccurrenceId, f.pass.metadata.includeOccurrences[0]!.id);
    const external = new PreprocessorInactiveRegionCollector().collectWithOrigins(f.input.preprocessorConditionalBlocks);
    assert.deepEqual(external.map(r => r.location.source.getText(r.location.span).trim()), ['DCL ExternalDead FIXED;']);
});

test('first pass exposes compiler regions and Validator publishes a scoped unnecessary hint', async () => {
    const text = header + '#IF 0;\nDCL Dead FIXED;\n#FIN;\nMODEND;';
    const f = fixture(text);
    const result = await new Validator(logger).analyze({uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings, f.resolver);
    assert.deepEqual(texts(f.regions), ['DCL Dead FIXED;']);
    assert.equal(f.regions[0]!.location.source, f.root);
    const regions = result.rootAnalysis.compilerInactiveRegions;
    assert.deepEqual(texts(regions), ['DCL Dead FIXED;']);
    const hints = [...result.problems].filter(p => p.message === 'Inaktiver Code (Compiler).');
    assert.equal(hints.length, 1);
    assert.equal(hints[0]!.location, regions[0]!.location);
    assert.equal(hints[0]!.location.source, result.rootAnalysis.source);
    assert.equal(hints[0]!.severity, Severity.Hint);
    assert.deepEqual(hints[0]!.tags, [ProblemTag.Unnecessary]);
    assert.equal(hints[0]!.includeOccurrenceId, undefined);
    assert.equal(result.hasErrors(), false);
});


test('compiler inactive regions survive the AnalysisResult graph transport with exact include and lexical identity', async () => {
    const text = header + `P: PROC;
DCL Flag INV FIXED INIT(0);
#include "Shared.INC"
END;
Q: PROC;
DCL Flag INV FIXED INIT(1);
#INCLUDE Shared.INC;
END;
#IF 0;
DCL Dead FIXED;
#FIN;
MODEND;`;
    const f = fixture(text, {'Shared.INC': '#IF Flag;\nDCL Left FIXED;\n#ELSE;\nDCL Right FIXED;\n#FIN;\n!:Flag DCL Extra FIXED;\n'});
    const original = await new Validator(logger).analyze({uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings, f.resolver);
    const wire = encodeAnalysisResult(original);
    const restored = decodeAnalysisResult(structuredClone(wire));
    const regions = restored.rootAnalysis.compilerInactiveRegions;
    assert.deepEqual(texts(regions), ['DCL Left FIXED;', 'DCL Extra FIXED;', 'DCL Right FIXED;', 'DCL Dead FIXED;']);
    assert.deepEqual(regions.map(r => [r.kind, r.includeOccurrenceId, r.location.span, r.lexicalLocation.span]),
        original.rootAnalysis.compilerInactiveRegions.map(r => [r.kind, r.includeOccurrenceId, r.location.span, r.lexicalLocation.span]));
    assertDirect(regions);
    const hints = [...restored.problems].filter(p => p.message === 'Inaktiver Code (Compiler).');
    assert.equal(hints.length, regions.length);
    for (const [index, region] of regions.entries()) {
        const occurrence = restored.includeOccurrences.find(o => o.id === region.includeOccurrenceId);
        assert.equal(region.location.source, occurrence?.source ?? restored.rootAnalysis.source);
        assert.equal(region.lexicalLocation.source, regions[0]!.lexicalLocation.source);
        assert.ok(region.lexicalLocation.source instanceof CompilerSource && region.lexicalLocation.source.isSealed);
        assert.equal(hints[index]!.location.source, region.location.source);
        assert.deepEqual(hints[index]!.location.span, region.location.span);
        assert.equal(hints[index]!.includeOccurrenceId, region.includeOccurrenceId);
        assert.deepEqual(hints[index]!.tags, [ProblemTag.Unnecessary]);
    }
    assert.throws(() => decodeAnalysisResult({...wire, version: 2} as unknown as typeof wire), /version/);
    const entry = wire.analyses[0]!;
    const {compilerInactiveRegions: _omitted, ...incomplete} = entry;
    assert.throws(() => decodeAnalysisResult({...wire, analyses: [incomplete]} as unknown as typeof wire), /Missing compiler inactive regions/);
    assert.throws(() => decodeAnalysisResult({...wire, analyses: [{...entry, compilerInactiveRegions: [{...entry.compilerInactiveRegions[0]!, kind: 'unknown'}]}]} as unknown as typeof wire), /Unsupported compiler inactive region kind/);
});


test('partial macro output and generated switch prefixes are not falsely marked inactive', () => {
    const f = fixture('#define MIXED "#IF 0; DCL Dead FIXED;"\n#define SWITCH "!:Off DCL Dead2 FIXED;"\n' + header + `#DEFINE Off = 0;
MIXED
#FIN;
SWITCH
MODEND;`);
    assert.deepEqual([...f.problems, ...f.pass.lexicalProblems, ...f.pass.parserProblems].map(p => p.message), []);
    assert.deepEqual(texts(f.regions), []);
    assert.equal(f.pass.switchedComments.length, 1);
    assert.equal(f.pass.switchedComments[0]!.result.active, false);
});

test('recursive macro expansion is marked only at its inactive outer invocation and retains occurrence and lexical identity', async () => {
    const text = '#define TYPEWORD "FIXED"\n#define DECL "DCL Dead TYPEWORD;"\n' + header + `P: PROC;
DCL Flag INV FIXED INIT(0);
#include "Shared.INC"
END;
Q: PROC;
DCL Flag INV FIXED INIT(1);
#include "Shared.INC"
END;
#INCLUDE Tail.INC;
MODEND;`;
    const f = fixture(text, {'Shared.INC': '#IF Flag;\nDECL\n#FIN;\n', 'Tail.INC': 'Later: PROC; END;'});
    const original = await new Validator(logger).analyze({uri, getText: () => text} as Parameters<Validator['analyze']>[0], defaultSettings, f.resolver);
    assert.equal(original.hasErrors(), false);
    const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    for (const result of [original, restored]) {
        const regions = result.rootAnalysis.compilerInactiveRegions;
        assert.deepEqual(texts(regions), ['DECL']);
        const region = regions[0]!;
        assert.equal(region.location.source, result.includeOccurrences[0]!.source);
        assert.equal(region.includeOccurrenceId, result.includeOccurrences[0]!.id);
        assert.equal(region.lexicalLocation.source.getText(region.lexicalLocation.span), 'DCL Dead FIXED;');
        const hints = [...result.problems].filter(p => p.message === 'Inaktiver Code (Compiler).');
        assert.equal(hints.length, 1);
        assert.equal(hints[0]!.includeOccurrenceId, region.includeOccurrenceId);
    }
});

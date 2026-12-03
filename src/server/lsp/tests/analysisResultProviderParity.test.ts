// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as path from 'node:path';
import { WorkerAnalysisExecutor } from '../../utility/workerAnalysisExecutor';
import type { AnalysisExecutionInput } from '../../utility/analysisExecutor';
import { TextDocument } from 'vscode-languageserver-textdocument';
import type { TextDocuments } from 'vscode-languageserver/node';
import { Validator } from '../../validation/validator';
import type { AnalysisResult } from '../../validation/analysisResult';
import { defaultSettings } from '../../settings/pearlSettings';
import { DocumentRegistry } from '../../utility/documentRegistry';
import type { WorkspaceManager } from '../../utility/workspace';
import type { Logger } from '../../utility/logging/logger';
import { encodeAnalysisResult, decodeAnalysisResult } from '../../utility/transport/analysisResultTransport';
import { AstLookupResultDocumentationProvider } from '../../documentation/astLookupResultDocumentationProvider';
import { CompilerControlLookup } from '../../preproc/compilerControlLookup';
import { compilerMacroDocumentation } from '../../documentation/compilerMacroDocumentation';
import { CompilerControlDocumentationProvider } from '../../documentation/compilerControlDocumentationProvider';
import { PreprocessorConditionalBlockLookup } from '../../preproc/preprocessorConditionalBlockLookup';
import { PreprocessorConditionalBlockDocumentationProvider } from '../../documentation/preprocessorConditionalBlockDocumentationProvider';
import { MacroDocumentationProvider } from '../../documentation/macroDocumentationProvider';
import { createHover } from '../createHover';
import { lookupSymbolDefinition } from '../../semantic/bindingIndex';
import { mapLspLocation } from '../lspLocationMapper';
import { findReferences } from '../findReferences';
import { documentHighlightsForSource } from '../createDocumentHighlights';
import { CallHierarchyProvider } from '../callHierarchy';
import { lookupDefinitionTarget } from '../definitionTarget';
import { definitionTargetNavigationContext } from '../definitionNavigationContext';
import { identifierEndFallbackPosition } from '../identifierEndFallback';
import { findMacroReferences } from '../findMacroReferences';
import { mapDiagnostics } from '../diagnosticMapper';
import { DiagnosticPublicationManager } from '../diagnosticPublicationManager';
import { createFoldingRangesForDocument } from '../createFoldingRangesForDocument';
import { createSignatureHelp } from '../createSignatureHelp';
import { SemanticTokenService } from '../../semanticTokens/semanticTokenService';
import { TokenLegend } from '../../semanticTokens/tokenLegend';

const base = 'file:///parity/';
const firstUri = base + 'First.P';
const secondUri = base + 'Second.P';
const headerUri = base + 'Shared.inc';
const firstText = `MODULE First;
PROBLEM;
#include "Shared.inc"
#include "Shared.inc"
P: PROC;
  DCL Local FIXED;
  Local := 1;
  Local := Local + 1;
END;
MODEND;`;
const secondText = `MODULE Second;
PROBLEM;
#include "Shared.inc"
Q: PROC;
  DCL Other FIXED;
  Other := 2;
END;
MODEND;`;
const headerText = `#ifndef SHARED_GUARD
#define SHARED_GUARD
DCL Shared FIXED;
#endif
`;
const quiet: Logger = { info() {}, warn() {}, error() {} };

/** Real registry state, with deterministic in-memory editor documents and includes. */
class MemoryRegistry extends DocumentRegistry {
    constructor(readonly files: ReadonlyMap<string, TextDocument>) {
        super({ get: (uri: string) => files.get(uri) } as TextDocuments<TextDocument>);
    }

    override get(uri: string): TextDocument | null {
        return this.files.get(uri) ?? null;
    }
}

function makeDocuments(): Map<string, TextDocument> {
    return new Map([
        [firstUri, TextDocument.create(firstUri, 'pearl', 1, firstText)],
        [secondUri, TextDocument.create(secondUri, 'pearl', 1, secondText)],
        [headerUri, TextDocument.create(headerUri, 'pearl', 1, headerText)]
    ]);
}

type ResultPair = Readonly<{
    original: readonly [AnalysisResult, AnalysisResult];
    restored: readonly [AnalysisResult, AnalysisResult];
}>;

let resultPromise: Promise<ResultPair> | undefined;
function results(): Promise<ResultPair> {
    resultPromise ??= (async () => {
        const docs = makeDocuments();
        const registry = new MemoryRegistry(docs);
        const validator = new Validator({} as WorkspaceManager, registry, quiet);
        const first = await validator.analyze(docs.get(firstUri)!, defaultSettings);
        const second = await validator.analyze(docs.get(secondUri)!, defaultSettings);
        const transport = (result: AnalysisResult) =>
            decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
        const restoredFirst = transport(first);
        const restoredSecond = transport(second);
        assert.notEqual(restoredFirst, first);
        assert.notEqual(restoredFirst.rootAnalysis.ast, first.rootAnalysis.ast);
        return { original: [first, second], restored: [restoredFirst, restoredSecond] };
    })();
    return resultPromise;
}

function harness(pair: readonly [AnalysisResult, AnalysisResult]) {
    const docs = makeDocuments();
    const registry = new MemoryRegistry(docs);
    for (const [index, uri] of [firstUri, secondUri].entries()) {
        registry.beginAnalysis(uri);
        registry.setAnalysisResult(uri, docs.get(uri)!.version, pair[index]!);
    }
    return { docs, registry, first: pair[0], second: pair[1] };
}

function cursor(document: TextDocument, text: string, needle: string, from = 0) {
    const index = text.indexOf(needle, from);
    assert.ok(index >= 0, `Missing fixture token ${needle}`);
    return document.positionAt(index);
}

/** Same compiler lookup and documentation provider used by the Hover handler. */
function astHover(result: AnalysisResult, uri: string, offset: number) {
    const analysis = result.rootAnalysis;
    const lookup = analysis.ast.lookupSourceValue({ uri, offset });
    assert.ok(lookup, `AST lookup missing for ${uri}@${offset}`);
    const markdown = AstLookupResultDocumentationProvider.getDocumentation(
        lookup, analysis.semanticContext, analysis.callSignatures
    );
    assert.ok(markdown, `Hover documentation missing for ${uri}@${offset}`);
    return createHover(markdown);
}

function definition(result: AnalysisResult, registry: DocumentRegistry, uri: string, offset: number) {
    const lookup = result.rootAnalysis.ast.lookupSourceValue({ uri, offset });
    assert.ok(lookup, `Definition AST lookup missing for ${uri}@${offset}`);
    const semantic = result.rootAnalysis.semanticContext;
    assert.ok(semantic, 'Missing semantic context');
    const target = lookupSymbolDefinition(semantic.bindings, lookup.element);
    assert.ok(target?.location, `Missing bound definition for ${String(lookup.element.value)}`);
    const mapped = mapLspLocation(target.location, registry);
    assert.ok(mapped, 'Missing physical definition target');
    return mapped;
}

function diagnostics(pair: readonly [AnalysisResult, AnalysisResult]) {
    const { registry } = harness(pair);
    const emitted: { uri: string; diagnostics: unknown[] }[] = [];
    const publisher = new DiagnosticPublicationManager((uri, values) =>
        emitted.push({ uri, diagnostics: values })
    );
    for (const [index, uri] of [firstUri, secondUri].entries()) {
        const result = pair[index]!;
        publisher.publish(uri, mapDiagnostics(result.problems, registry),
            [...result.files.keys(), ...(result.includedSourceUris ?? [])], result.includeOccurrences);
    }
    const overview = structuredClone(emitted);
    const options = registry.getIncludeContextOptions(headerUri, 1);
    for (const option of options) {
        assert.ok(publisher.selectContext(headerUri, option.unitUri, option.occurrence?.id));
    }
    return { overview, selected: emitted.slice(overview.length), options: options.map(item => ({
        unitUri: item.unitUri, id: item.occurrence?.id,
        span: item.occurrence?.expandedSpan
    })) };
}

test('provider parity: semantic hover, definition, references, document highlights and folding on a real translation unit', async () => {
    const { original, restored } = await results();
    const probe = (pair: readonly [AnalysisResult, AnalysisResult]) => {
        const { registry, docs, first } = harness(pair);
        const document = docs.get(firstUri)!;
        const offset = firstText.indexOf('Local := Local') + 'Local := '.length;
        assert.ok(offset > 0);
        const point = document.positionAt(offset);
        const hover = astHover(first, firstUri, offset);
        const target = definition(first, registry, firstUri, offset);
        const refs = findReferences(first.rootAnalysis, firstUri, point, true, registry);
        const refsWithoutDeclaration = findReferences(first.rootAnalysis, firstUri, point, false, registry);
        const highlights = documentHighlightsForSource(firstUri, point, registry);
        assert.deepEqual(highlights.map(item => item.range), refs.map(ref => ref.range));
        assert.deepEqual(highlights.map(item => item.kind), [1, 3, 3, 2]);
        const fold = createFoldingRangesForDocument(document, first, undefined, quiet);
        assert.ok(refs.length >= 2, 'Semantic reference provider must return real occurrences');
        assert.ok(refsWithoutDeclaration.length >= 1, 'Reference provider must return usages');
        assert.ok(fold.length >= 1, 'Procedure folding must be present');
        assert.equal(target.uri, firstUri);
        return { hover, target, refs, refsWithoutDeclaration, highlights, fold };
    };
    assert.deepEqual(probe(restored), probe(original));
});

test('provider parity: guarded include hover and physical/AST folding in both executions', async () => {
    const { original, restored } = await results();
    const probe = (pair: readonly [AnalysisResult, AnalysisResult]) => {
        const { docs, registry } = harness(pair);
        const options = registry.getIncludeContextOptions(headerUri, 1);
        assert.equal(options.length, 3, 'Two includes in First.P and one in Second.P');
        const included = docs.get(headerUri)!;
        return options.map(option => {
            assert.ok(option.occurrence);
            assert.ok(registry.selectIncludeContextOption(headerUri, 1,
                option.unitUri, option.occurrence.id));
            const result = registry.getAnalysisResultForSource(headerUri, 1);
            assert.ok(result);
            const position = registry.getSourceLookupPosition(headerUri, 1,
                headerText.indexOf('SHARED_GUARD') + 2);
            const conditional = PreprocessorConditionalBlockLookup.lookup(
                result.rootAnalysis.preprocessorConditionalBlocks,
                position,
                option.occurrence.id
            );
            assert.ok(conditional, 'Conditional hover must respect selected include execution');
            return {
                option: { unitUri: option.unitUri, occurrenceId: option.occurrence.id },
                selected: registry.getSelectedIncludeContextOption(headerUri, 1)?.occurrence?.id,
                condition: conditional.block.conditionSatisfied,
                hover: createHover(PreprocessorConditionalBlockDocumentationProvider.getDocumentation(conditional)),
                folding: createFoldingRangesForDocument(included, result, option.occurrence, quiet)
            };
        });
    };
    const before = probe(original);
    const after = probe(restored);
    assert.deepEqual(after, before);
    assert.deepEqual(before.map(value => value.condition), [true, false, true]);
    assert.ok(before.every(value => value.folding.length >= 1));
});

test('provider parity: CodeLens context options, selection and diagnostic publication', async () => {
    const { original, restored } = await results();
    const before = diagnostics(original);
    const after = diagnostics(restored);
    assert.equal(before.options.length, 3);
    assert.ok(before.overview.length > 0, 'Diagnostic publisher must emit real notifications');
    assert.deepEqual(after, before);
});

test('provider parity: macro hover, definition and Find References', async () => {
    const { original, restored } = await results();
    const probe = (pair: readonly [AnalysisResult, AnalysisResult]) => {
        const { registry, docs, first } = harness(pair);
        const document = docs.get(headerUri)!;
        const position = cursor(document, headerText, '#define SHARED_GUARD');
        const point = document.positionAt(document.offsetAt(position) + '#define '.length + 2);
        const macro = first?.lookupMacro({ uri: headerUri, offset: document.offsetAt(point) });
        assert.ok(macro, 'Macro definition lookup must work');
        const refs = findMacroReferences(first.rootAnalysis.macroOccurrences,
            headerUri, point, true, registry);
        assert.ok(refs && refs.length >= 1, 'Macro references must include definition');
        return {
            hover: createHover(MacroDocumentationProvider.getDocumentation(macro)),
            definition: macro.definition.location && mapLspLocation(macro.definition.location, registry),
            refs
        };
    };
    assert.deepEqual(probe(restored), probe(original));
});

test('provider parity: LSP signature help at an actual call site', async () => {
    const uri = base + 'Signature.P';
    const text = `MODULE Sig; PROBLEM;\nSPC Handler ENTRY(FIXED, FLOAT);\nMain: TASK; CALL Handler(1, 2.0); END;\nMODEND;`;
    const doc = TextDocument.create(uri, 'pearl', 1, text);
    const registry = new MemoryRegistry(new Map([[uri, doc]]));
    const result = await new Validator({} as WorkspaceManager, registry, quiet)
        .analyze(doc, defaultSettings);
    const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(result)));
    const offset = text.indexOf('Handler(1') + 'Handler(1, '.length;
    const lookup = (r: AnalysisResult) => {
        const context = r.rootAnalysis.callSignatureHelp?.lookup({ uri, offset });
        assert.ok(context, 'Call site must produce a signature-help context');
        return createSignatureHelp(context);
    };
    assert.deepEqual(lookup(restored), lookup(result));
});

test('provider parity: stale document versions cannot resurrect included contexts', async () => {
    const { original, restored } = await results();
    const probe = (pair: readonly [AnalysisResult, AnalysisResult]) => {
        const { registry } = harness(pair);
        const before = registry.getIncludeContextOptions(headerUri, 1).length;
        const stale = registry.getIncludeContextOptions(headerUri, 2).length;
        const unresolved = registry.getAnalysisResultForSource(headerUri, 2);
        return { before, stale, unresolved: unresolved === undefined };
    };
    assert.deepEqual(probe(restored), probe(original));
    assert.deepEqual(probe(original), { before: 3, stale: 0, unresolved: true });
});


test('provider parity: semantic tokens on root and selected repeated include occurrences', async () => {
    const { original, restored } = await results();
    const probe = async (pair: readonly [AnalysisResult, AnalysisResult]) => {
        const { registry } = harness(pair);
        const service = new SemanticTokenService(registry, quiet, new TokenLegend());
        const root = await service.handleFull({ textDocument: { uri: firstUri } });
        assert.ok(root.data.length > 0, 'Root must expose real classified tokens');
        const header: number[][] = [];
        for (const option of registry.getIncludeContextOptions(headerUri, 1)) {
            assert.ok(option.occurrence);
            assert.ok(registry.selectIncludeContextOption(headerUri, 1,
                option.unitUri, option.occurrence.id));
            const tokens = await service.handleFull({ textDocument: { uri: headerUri } });
            header.push([...tokens.data]);
        }
        return { root: root.data, header };
    };
    assert.deepEqual(await probe(restored), await probe(original));
});


test('provider parity: compiler control hover follows registry selection and disappears on an ambiguous include', async () => {
    const rootText = `MODULE Main; PROBLEM;
P: PROC;
DCL Flag INV FIXED INIT(0);
#INCLUDE Shared.inc;
END;
Q: PROC;
DCL Flag INV FIXED INIT(1);
#INCLUDE Shared.inc;
END;
MODEND;`;
    const includeText = '#IF Flag;\nDCL A FIXED;\n#ELSE;\nDCL B FIXED;\n#FIN;\n!:Flag DCL C FIXED;\n';
    const docs = new Map([
        [firstUri, TextDocument.create(firstUri, 'pearl', 1, rootText)],
        [headerUri, TextDocument.create(headerUri, 'pearl', 1, includeText)]
    ]);
    const registry = new MemoryRegistry(docs);
    const original = await new Validator({} as WorkspaceManager, registry, quiet).analyze(docs.get(firstUri)!, defaultSettings);
    assert.equal(original.hasErrors(), false);
    const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    function probe(result: AnalysisResult) {
        const registry = new MemoryRegistry(docs);
        registry.beginAnalysis(firstUri);
        registry.setAnalysisResult(firstUri, 1, result);
        assert.equal(registry.getAnalysisResultForSource(headerUri, 1), undefined);
        const options = registry.getIncludeContextOptions(headerUri, 1);
        assert.equal(options.length, 2);
        const contents = options.map(option => {
            assert.ok(registry.selectIncludeContextOption(headerUri, 1, firstUri, option.occurrence?.id));
            const analysis = registry.getAnalysisResultForSource(headerUri, 1)!;
            return ['#IF', 'Flag', '#ELSE', '#FIN', '!:Flag'].map(token => {
                const position = registry.getSourceLookupPosition(headerUri, 1, includeText.indexOf(token));
                const match = CompilerControlLookup.lookup(analysis.rootAnalysis.compilerControls, position);
                assert.ok(match);
                return createHover(CompilerControlDocumentationProvider.getDocumentation(match));
            });
        });
        registry.clearIncludeContext(headerUri);
        assert.equal(registry.getAnalysisResultForSource(headerUri, 1), undefined);
        return contents;
    }
    const before = probe(original);
    assert.deepEqual(probe(restored), before);
    assert.match(JSON.stringify(before[0]), /Condition not satisfied/);
    assert.match(JSON.stringify(before[1]), /Condition satisfied/);
});


// Use the very same target resolution as both server definition requests.
function navigation(registry: DocumentRegistry, uri: string, offset: number) {
    const document = registry.get(uri)!;
    const result = registry.getAnalysisResultForSource(uri, document.version);
    if (!result) return undefined;
    const point = document.positionAt(offset);
    const fallback = identifierEndFallbackPosition(document, point);
    const option = registry.getSelectedIncludeContextOption(uri, document.version)?.occurrence;
    return lookupDefinitionTarget(result, registry.getSourceLookupPosition(uri, document.version, offset),
        fallback && registry.getSourceLookupPosition(uri, document.version, document.offsetAt(fallback)),
        option?.id, registry.hasRepeatedSourceOccurrences(uri, document.version));
}

async function navigationFixture(root: string, includes: Record<string, string> = {}) {
    const docs = new Map([[firstUri, TextDocument.create(firstUri, 'pearl', 1, root)]]);
    for (const [file, text] of Object.entries(includes)) {
        docs.set(base + file, TextDocument.create(base + file, 'pearl', 1, text));
    }
    const registry = new MemoryRegistry(docs);
    const original = await new Validator({} as WorkspaceManager, registry, quiet).analyze(docs.get(firstUri)!, defaultSettings);
    const restored = decodeAnalysisResult(structuredClone(encodeAnalysisResult(original)));
    return { original, restored, registryFor(result: AnalysisResult) {
        const registry = new MemoryRegistry(docs);
        registry.beginAnalysis(firstUri);
        registry.setAnalysisResult(firstUri, 1, result);
        return registry;
    } };
}

test('compiler control navigation: bound conditions and switches share references with PEARL and DEFINE', async () => {
    const root = `MODULE Main; PROBLEM;
#DEFINE Flag = 1;
#DEFINE Copy = Flag;
#IF Flag > 0;
#IFDEF Flag;
#IFUDEF Flag;
#FIN;
#FIN;
#FIN;
!:Flag DCL Live FIXED;
P: PROC;
DCL Value FIXED;
Value = Flag;
END;
MODEND;`;
    const fixture = await navigationFixture(root);
    assert.equal(fixture.original.hasErrors(), false);
    const offsets = [...root.matchAll(/\bFlag\b/g)].map(match => match.index!);
    for (const result of [fixture.original, fixture.restored]) {
        const registry = fixture.registryFor(result);
        const doc = registry.get(firstUri)!;
        for (const offset of offsets) {
            for (const cursor of [offset, offset + 'Flag'.length]) {
                const target = navigation(registry, firstUri, cursor);
                assert.equal(target?.kind, 'semantic', `cursor ${cursor}`);
                assert.ok(target.kind === 'semantic');
                assert.deepEqual(mapLspLocation(target.definition.location!, registry)?.range.start, doc.positionAt(offsets[0]!));
                const refs = findReferences(result.rootAnalysis, firstUri, doc.positionAt(cursor), true, registry);
                assert.deepEqual(refs.map(ref => doc.offsetAt(ref.range.start)), offsets);
                const uses = findReferences(result.rootAnalysis, firstUri, doc.positionAt(cursor), false, registry);
                assert.deepEqual(uses.map(ref => doc.offsetAt(ref.range.start)), offsets.slice(1));
            }
        }
        for (const token of ['#IF Flag', '#ELSE', '#FIN', '!:Flag']) {
            const offset = root.indexOf(token);
            if (offset >= 0) assert.equal(navigation(registry, firstUri, offset), undefined);
        }
    }
});

test('compiler control navigation: unknown, skipped and synthetic names have no physical definition', async () => {
    const root = `MODULE Main; PROBLEM;
#DEFINE Flag = 1;
#IFUDEF Missing;
#FIN;
#IF 0;
#IF Flag;
#FIN;
!:Flag DCL Never FIXED;
#FIN;
!:Missing DCL Other FIXED;
#IFDEF P_PPC;
#FIN;
MODEND;`;
    const fixture = await navigationFixture(root);
    assert.equal(fixture.original.hasErrors(), false);
    for (const result of [fixture.original, fixture.restored]) {
        const registry = fixture.registryFor(result);
        const doc = registry.get(firstUri)!;
        for (const offset of [root.indexOf('Missing'), root.indexOf('Flag;', root.indexOf('#IF 0')), root.indexOf('Flag DCL'), root.lastIndexOf('Missing'), root.indexOf('P_PPC')]) {
            assert.ok(offset >= 0);
            assert.equal(navigation(registry, firstUri, offset), undefined);
            const refs = findReferences(result.rootAnalysis, firstUri, doc.positionAt(offset), true, registry);
            // A synthetic compiler constant can have references but no source declaration.
            if (offset !== root.indexOf('P_PPC')) assert.deepEqual(refs, []);
        }
    }
});

test('compiler control navigation: repeated internal includes select the correct local constant and target occurrence', async () => {
    const root = `MODULE Main; PROBLEM;
P: PROC;
#INCLUDE Constants.inc;
#INCLUDE Shared.inc;
END;
Q: PROC;
#INCLUDE Constants.inc;
#INCLUDE Shared.inc;
END;
MODEND;`;
    const shared = '#IF Flag;\nDCL Live FIXED;\n#FIN;\n!:Flag DCL Other FIXED;\n';
    const constants = '#DEFINE Flag = 1;\n';
    const fixture = await navigationFixture(root, {'Shared.inc': shared, 'Constants.inc': constants});
    assert.equal(fixture.original.hasErrors(), false);
    const constantsUri = base + 'Constants.inc';
    for (const result of [fixture.original, fixture.restored]) {
        const registry = fixture.registryFor(result);
        assert.equal(navigation(registry, headerUri, shared.indexOf('Flag')), undefined);
        assert.deepEqual(documentHighlightsForSource(headerUri,
            registry.get(headerUri)!.positionAt(shared.indexOf('Flag')), registry), []);
        const options = registry.getIncludeContextOptions(headerUri, 1);
        const declarations = result.includeOccurrences.filter(occ => occ.sourceUri === constantsUri);
        assert.equal(options.length, 2);
        assert.equal(declarations.length, 2);
        for (const option of options) {
            assert.ok(registry.selectIncludeContextOption(headerUri, 1, firstUri, option.occurrence?.id));
            const source = registry.get(headerUri)!;
            const offset = shared.indexOf('Flag');
            const target = navigation(registry, headerUri, offset);
            assert.ok(target?.kind === 'semantic');
            const expected = declarations.find(occ => occ.expandedSpan.end <= option.occurrence!.expandedSpan.start
                && !declarations.some(other => other.expandedSpan.start > occ.expandedSpan.start && other.expandedSpan.end <= option.occurrence!.expandedSpan.start));
            assert.ok(expected);
            assert.equal(target.definition.location?.source, expected.source);
            const request = { textDocument: {uri: headerUri}, position: source.positionAt(offset), targetUri: constantsUri,
                targetStart: registry.get(constantsUri)!.positionAt(constants.indexOf('Flag')) };
            assert.equal(definitionTargetNavigationContext(result, target, request, registry)?.occurrenceId, expected.id);
            assert.equal(definitionTargetNavigationContext(result, target, {...request, targetStart: {line: 0, character: 0}}, registry), undefined);
            assert.equal(registry.getSelectedIncludeContextOption(constantsUri, 1), undefined); // read-only
            const refs = findReferences(result.rootAnalysis, headerUri, source.positionAt(offset), true, registry,
                undefined, option.occurrence?.expandedSpan, option.occurrence?.source);
            assert.equal(refs.length, 3);
            assert.equal(refs.filter(ref => ref.uri === headerUri).length, 2);
            assert.equal(refs.filter(ref => ref.uri === constantsUri).length, 1);
            const highlights = documentHighlightsForSource(headerUri, source.positionAt(offset), registry);
            assert.deepEqual(highlights.map(item => item.range), refs.filter(ref => ref.uri === headerUri).map(ref => ref.range));
            assert.ok(highlights.every(item => item.kind === 1));
        }
    }
});

test('compiler include navigation: F12 resolves active paths and nested execution metadata, not missing or skipped paths', async () => {
    const root = `MODULE Main; PROBLEM;
#INCLUDE Outer.inc;
#IF 0;
#INCLUDE Dead.inc;
#FIN;
#INCLUDE Missing.inc;
P: PROC;
#INCLUDE Outer.inc;
END;
MODEND;`;
    const outer = '#INCLUDE Leaf.inc;\n';
    const fixture = await navigationFixture(root, {'Outer.inc': outer, 'Leaf.inc': 'DCL Value FIXED;\n', 'Dead.inc': ''});
    const outerUri = base + 'Outer.inc';
    const leafUri = base + 'Leaf.inc';
    for (const result of [fixture.original, fixture.restored]) {
        const registry = fixture.registryFor(result);
        assert.equal(navigation(registry, firstUri, root.indexOf('Dead.inc')), undefined);
        assert.equal(navigation(registry, firstUri, root.indexOf('Missing.inc')), undefined);
        assert.equal(navigation(registry, outerUri, outer.indexOf('Leaf.inc')), undefined);
        const doc = registry.get(firstUri)!;
        for (const offset of [root.indexOf('Outer.inc'), root.lastIndexOf('Outer.inc')]) {
            const target = navigation(registry, firstUri, offset);
            assert.ok(target?.kind === 'include');
            assert.equal(target.occurrence.sourceUri, outerUri);
            assert.equal(navigation(registry, firstUri, offset - '#INCLUDE '.length)?.kind, 'include');
            const request = { textDocument: {uri: firstUri}, position: doc.positionAt(offset), targetUri: outerUri, targetStart: {line: 0, character: 0} };
            const context = definitionTargetNavigationContext(result, target, request, registry);
            assert.equal(context?.occurrenceId, target.occurrence.id);
            assert.equal(definitionTargetNavigationContext(result, target, {...request, targetUri: leafUri}, registry), undefined);
            assert.ok(registry.selectIncludeContextOption(outerUri, 1, firstUri, context?.occurrenceId));
            const leaf = navigation(registry, outerUri, outer.indexOf('Leaf.inc'));
            assert.ok(leaf?.kind === 'include');
            assert.equal(leaf.occurrence.sourceUri, leafUri);
            assert.deepEqual(leaf.occurrence.sites.slice(0, -1), target.occurrence.sites);
            const leafRequest = { textDocument: {uri: outerUri}, position: {line: 0, character: 10}, targetUri: leafUri, targetStart: {line: 0, character: 0} };
            assert.equal(definitionTargetNavigationContext(result, leaf, leafRequest, registry)?.occurrenceId, leaf.occurrence.id);
            assert.equal(registry.getSelectedIncludeContextOption(leafUri, 1), undefined);
        }
    }
});

test('definition navigation preserves external macro precedence in compiler conditions and ordinary AST navigation', async () => {
    const root = `#define NAME "Flag"
MODULE Main; PROBLEM;
#DEFINE Flag = 1;
#IF NAME;
DCL A FIXED;
#FIN;
P: PROC;
A = Flag;
END;
MODEND;`;
    const fixture = await navigationFixture(root);
    assert.equal(fixture.original.hasErrors(), false);
    for (const result of [fixture.original, fixture.restored]) {
        const registry = fixture.registryFor(result);
        const target = navigation(registry, firstUri, root.lastIndexOf('NAME'));
        assert.ok(target?.kind === 'macro');
        assert.equal(target.location.span.start, root.indexOf('NAME'));
        assert.equal(navigation(registry, firstUri, root.lastIndexOf('Flag'))?.kind, 'semantic');
    }
});


test('phase integration: repeated external include resolves macro and compiler hover using the selected physical execution', async () => {
    const root = `#define NAME "Flag"
MODULE Main; PROBLEM;
P: PROC;
DCL Flag INV FIXED INIT(0);
#include "Shared.inc"
END;
#undef NAME
#define NAME "Other"
Q: PROC;
DCL Other INV FIXED INIT(1);
#include "Shared.inc"
END;
MODEND;`;
    const shared = '#IF NAME;\nDCL Live FIXED;\n#FIN;\n';
    const fixture = await navigationFixture(root, {'Shared.inc': shared});
    assert.equal(fixture.original.hasErrors(), false);
    for (const result of [fixture.original, fixture.restored]) {
        const registry = fixture.registryFor(result);
        assert.equal(navigation(registry, headerUri, shared.indexOf('NAME')), undefined);
        const occurrences = result.includeOccurrences.filter(o => o.sourceUri === headerUri);
        assert.equal(occurrences.length, 2);
        const definitions = [...root.matchAll(/#define NAME/g)].map(m => m.index! + '#define '.length);
        for (const [i, occurrence] of occurrences.entries()) {
            assert.ok(registry.selectIncludeContextOption(headerUri, 1, firstUri, occurrence.id));
            const offset = shared.indexOf('NAME');
            const position = registry.getSourceLookupPosition(headerUri, 1, offset);
            assert.equal(position.occurrenceSource, occurrence.source);
            const doc = compilerMacroDocumentation(result, position, true)!;
            assert.match(doc, i === 0 ? /#define NAME Flag[\s\S]*Condition not satisfied/ : /#define NAME Other[\s\S]*Condition satisfied/);
            for (const cursor of [offset, offset + 'NAME'.length]) {
                const target = navigation(registry, headerUri, cursor);
                assert.ok(target?.kind === 'macro');
                assert.equal(target.location.span.start, definitions[i]);
                const refs = findMacroReferences(result.rootAnalysis.macroOccurrences, headerUri,
                    registry.get(headerUri)!.positionAt(cursor), true, registry, occurrence.source);
                const first = registry.get(firstUri)!;
                assert.ok(refs?.some(ref => ref.uri === firstUri && first.offsetAt(ref.range.start) === definitions[i]));
                assert.ok(!refs?.some(ref => ref.uri === firstUri && first.offsetAt(ref.range.start) === definitions[1-i]));
            }
        }
    }
});

test('phase integration: executed compiler INCLUDE with macro-generated path retains file navigation precedence', async () => {
    const root = `#define PATH "Leaf.inc"
MODULE Main; PROBLEM;
#INCLUDE PATH;
MODEND;`;
    const fixture = await navigationFixture(root, {'Leaf.inc': 'DCL Leaf FIXED;'});
    assert.equal(fixture.original.hasErrors(), false);
    for (const result of [fixture.original, fixture.restored]) {
        const registry = fixture.registryFor(result);
        const offset = root.lastIndexOf('PATH');
        const target = navigation(registry, firstUri, offset);
        assert.ok(target?.kind === 'include');
        assert.equal(target.occurrence.sourceUri, base + 'Leaf.inc');
        assert.equal(target.occurrence.id, result.includeOccurrences[0]!.id);
        assert.match(compilerMacroDocumentation(result, {uri: firstUri, offset}, false)!, /# Macro/);
    }
});


test('call hierarchy uses the committed registry generation and selected include execution', async () => {
    const root = `MODULE Main; PROBLEM;
TYPE Pair STRUCT[Value FIXED];
#define Prec "FIXED(31)"
#include "Shared.inc"
#undef Prec
#define Prec "FIXED(15)"
#include "Shared.inc"
#undef Prec
A: PROC; DCL X Pair; DCL W FIXED(31); X=X+W; END;
B: PROC; DCL X Pair; DCL N FIXED(15); X=X+N; END;
MODEND;`;
    const shared = 'OPERATOR +(A INV Pair IDENT,B Prec) RETURNS(Pair); RETURN(A); END;\n';
    const fixture = await navigationFixture(root, {'Shared.inc': shared});
    assert.equal(fixture.original.hasErrors(), false);
    for (const result of [fixture.original, fixture.restored]) {
        const registry = fixture.registryFor(result);
        const provider = new CallHierarchyProvider(registry);
        const cursor = registry.get(headerUri)!.positionAt(shared.indexOf('+'));
        assert.deepEqual(provider.prepare(headerUri, cursor), []);
        const occurrences = result.includeOccurrences.filter(o => o.sourceUri === headerUri);
        assert.equal(occurrences.length, 2);
        assert.ok(registry.selectIncludeContextOption(headerUri, 1, firstUri, occurrences[0]!.id));
        const [first] = provider.prepare(headerUri, cursor); assert.ok(first);
        assert.ok(registry.selectIncludeContextOption(headerUri, 1, firstUri, occurrences[1]!.id));
        const [second] = provider.prepare(headerUri, cursor); assert.ok(second);
        assert.notDeepEqual(first.data, second.data);
        assert.equal(provider.incoming(first)[0]?.from.name, 'A');
        assert.equal(provider.incoming(second)[0]?.from.name, 'B');
        registry.invalidateUri(headerUri);
        assert.deepEqual(provider.incoming(first), []);
        assert.deepEqual(provider.outgoing(second), []);
    }
});


// Unlike the structuredClone parity cases above, this crosses the real Worker
// executor boundary and commits its result in the real registry. No fake worker.
test('real worker call hierarchy retains include identity and rejects superseded items', {timeout: 30000}, async () => {
    const root = `P=MPC603; SC=2000; MODULE Main; PROBLEM;
TYPE Pair STRUCT[Value FIXED];
SPC Helper PROC;
#define Prec "FIXED(31)"
#include "Shared.inc"
#undef Prec
#define Prec "FIXED(15)"
#include "Shared.inc"
#undef Prec
Helper: PROC; END;
A: PROC; DCL X Pair; DCL W FIXED(31); X=X+W; END;
B: PROC; DCL X Pair; DCL N FIXED(15); X=X+N; END;
MODEND;`;
    const shared = 'OPERATOR +(A INV Pair IDENT,B Prec) RETURNS(Pair); CALL Helper; RETURN(A); END;\n';
    const makeInput = (text: string, version: number): AnalysisExecutionInput => ({
        source: {uri:firstUri,languageId:'pearl',version,text}, settings:defaultSettings,
        includeSnapshots: {
            sources: [{uri:headerUri,languageId:'pearl',version:1,text:shared}],
            resolutions: [{includingUri:firstUri,includePath:'Shared.inc',targetUri:headerUri,found:true}]
        }
    });
    const docs = new Map([
        [firstUri, TextDocument.create(firstUri,'pearl',1,root)],
        [headerUri, TextDocument.create(headerUri,'pearl',1,shared)]
    ]);
    const registry = new MemoryRegistry(docs);
    const provider = new CallHierarchyProvider(registry);
    const worker = new WorkerAnalysisExecutor(path.join(__dirname, '../../utility/tests/fixtures/analysisWorkerBootstrap.cjs'));
    try {
        registry.beginAnalysis(firstUri);
        const initial = await worker.execute(makeInput(root,1));
        assert.equal(initial.hasErrors(),false);
        const local = await new Validator({} as WorkspaceManager,registry,quiet).analyze(docs.get(firstUri)!,defaultSettings);
        const facts = (result: AnalysisResult) => {
            const wire = encodeAnalysisResult(result);
            const context = wire.analyses[wire.rootIndex]!.semantic.context;
            return {callables:context.callables,calls:context.calls};
        };
        assert.deepEqual(facts(initial),facts(local));
        registry.setAnalysisResult(firstUri,1,initial);
        const position = docs.get(headerUri)!.positionAt(shared.indexOf('+'));
        assert.deepEqual(provider.prepare(headerUri,position),[]);
        const occurrences = initial.includeOccurrences.filter(o=>o.sourceUri===headerUri);
        assert.equal(occurrences.length,2);
        assert.ok(registry.selectIncludeContextOption(headerUri,1,firstUri,occurrences[0]!.id));
        const [wide] = provider.prepare(headerUri,position); assert.ok(wide);
        assert.ok(registry.selectIncludeContextOption(headerUri,1,firstUri,occurrences[1]!.id));
        const [narrow] = provider.prepare(headerUri,position); assert.ok(narrow);
        assert.notDeepEqual(wide.data,narrow.data);
        assert.equal(provider.incoming(wide)[0]?.from.name,'A');
        assert.equal(provider.incoming(narrow)[0]?.from.name,'B');
        assert.equal(provider.outgoing(wide)[0]?.to.name,'Helper');
        assert.equal(provider.outgoing(narrow)[0]?.to.name,'Helper');
        const [helper] = provider.prepare(firstUri,docs.get(firstUri)!.positionAt(root.indexOf('Helper:'))); assert.ok(helper);
        assert.equal(provider.incoming(helper).length,2);

        // The second request uses the SAME worker and removes A's operator
        // application. A prior generation must not be resolved by ordinal.
        const edited = root.replace('X=X+W;', 'W=1(31);');
        docs.set(firstUri,TextDocument.create(firstUri,'pearl',2,edited));
        registry.invalidateUri(firstUri);
        assert.deepEqual(provider.incoming(wide),[]);
        registry.beginAnalysis(firstUri);
        const replacement = await worker.execute(makeInput(edited,2));
        assert.equal(replacement.hasErrors(),false);
        registry.setAnalysisResult(firstUri,2,replacement);
        assert.deepEqual(provider.outgoing(wide),[]);
        assert.deepEqual(provider.incoming(narrow),[]);
        const freshOccurrences = replacement.includeOccurrences.filter(o=>o.sourceUri===headerUri);
        assert.ok(registry.selectIncludeContextOption(headerUri,1,firstUri,freshOccurrences[0]!.id));
        const [fresh] = provider.prepare(headerUri,position); assert.ok(fresh);
        assert.notDeepEqual(fresh.data,wide.data);
        assert.deepEqual(provider.incoming(fresh),[]);
        assert.equal(provider.outgoing(fresh)[0]?.to.name,'Helper');
        assert.ok(registry.selectIncludeContextOption(headerUri,1,firstUri,freshOccurrences[1]!.id));
        const [other] = provider.prepare(headerUri,position); assert.ok(other);
        assert.equal(provider.incoming(other)[0]?.from.name,'B');
    } finally { worker.dispose(); }
});

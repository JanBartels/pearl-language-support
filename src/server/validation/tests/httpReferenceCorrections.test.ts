// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AstKind } from '../../ast/astKind';
import type { AstNode } from '../../ast/astNode';
import { CompilerModeNode } from '../../ast/module/compilerModeNode';
import { ProcedureSpecificationParameterNode } from '../../ast/problem/procedures/procedureSpecificationParameterNode';
import { defaultSettings } from '../../settings/pearlSettings';
import { encodeAstGraph, decodeAstGraph } from '../../utility/transport/astGraphTransport';
import { Validator } from '../validator';

// Standalone reduced cases, not copies of the external HTTP project.
const logger = { info() {}, warn() {}, error() {} };
const uri = 'file:///reference-corrections.P';
async function analyze(text: string) {
    return new Validator(logger).analyze(
        { uri, getText: () => text } as Parameters<Validator['analyze']>[0],
        defaultSettings, { resolveInclude: () => null });
}
function nodes(root: AstNode): AstNode[] {
    return [root, ...root.getChildren().flatMap(nodes)];
}

test('MODE lists and grouped documentary parameters survive the actual AST transport', async () => {
    const text = `P=MPC603; SC=2000; MODE=NOLSTOP,DEBUG;
MODULE Demo; PROBLEM;
SPC External ENTRY((First,Second) FIXED, Last() CHAR(10) IDENT) GLOBAL;
MODEND DEBUG;`;
    const result = await analyze(text);
    assert.equal(result.hasErrors(), false, [...result.problems].map(p => p.message).join('\n'));
    const root = result.rootAnalysis.ast;
    const restored = decodeAstGraph(structuredClone(encodeAstGraph(root, [result.rootAnalysis.source]))).root;
    const mode = nodes(restored).find(n => n.kind === AstKind.CompilerMode);
    assert.ok(mode instanceof CompilerModeNode);
    assert.deepEqual(mode.modes.map(m => m.value), ['NOLSTOP','DEBUG']);
    const group = nodes(restored).find(n => n.kind === AstKind.ProcedureSpecificationParameter);
    assert.ok(group instanceof ProcedureSpecificationParameterNode);
    assert.deepEqual(group.identifiers?.identifiers.map(n => n.value), ['First','Second']);
    assert.equal(group.parameterCount, 2);
    assert.equal(group.type.parent, group);
    assert.equal(group.identifiers?.parent, group);
    for (const word of ['NOLSTOP','DEBUG','First','Second','Last']) {
        const position = { uri, offset: text.indexOf(word) + 1 };
        const original = root.lookupSourceValue(position);
        const decoded = restored.lookupSourceValue(position);
        assert.equal(original?.element.value, word);
        assert.equal(decoded?.element.value, word);
        assert.equal(decoded?.node.kind, original?.node.kind);
        if (word === 'DEBUG' || word === 'NOLSTOP') {
            assert.match(mode.documentationProvider().getDocumentation(mode, decoded!) ?? '', new RegExp(`# ${word}`));
        }
    }
});

test('one-way MODEND DEBUG rule is respected by the productive early semantic pipeline', async () => {
    const result = await analyze('P=MPC603; SC=2000; MODE=NOLSTOP; MODULE Demo; PROBLEM; MODEND DEBUG;');
    assert.equal(result.hasErrors(), false, [...result.problems].map(p => p.message).join('\n'));
});

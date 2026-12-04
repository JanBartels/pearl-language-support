// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DiagnosticSeverity, type Position, type Range } from 'vscode-languageserver/node';
import { LexerDiagnosticCode } from '../lexer/lexerDiagnosticCode';
import { ParserDiagnosticCode } from '../parser/parserDiagnosticCode';
import { PreprocDiagnosticCode } from '../preproc/preprocDiagnosticCode';
import { SemanticDiagnosticCode } from '../semantic/semanticDiagnostic';
import { LspDiagnosticCode } from './lspDiagnosticCode';
import type { MappedDiagnostic } from './diagnosticMapper';

const knownCodes: ReadonlySet<string> = new Set([
    ...Object.values(LexerDiagnosticCode), ...Object.values(ParserDiagnosticCode),
    ...Object.values(PreprocDiagnosticCode), ...Object.values(SemanticDiagnosticCode),
    ...Object.values(LspDiagnosticCode)
]);

export function isKnownDiagnosticCode(code: string): boolean {
    return knownCodes.has(code);
}

/** A normalized rule, not a settings or comment syntax. URIs are physical,
 * canonical URIs as used by the document registry. No wildcard codes or URIs.
 * An absent unit/occurrence restriction applies to every matching execution.
 * null occurrence explicitly means the root execution (not an unscoped include).
 * Range is half-open and matches the start of the primary diagnostic range.
 */
export interface DiagnosticSuppressionRule {
    readonly code: string;
    readonly sourceUri: string;
    readonly unitUri?: string;
    readonly occurrenceId?: string | null;
    readonly range?: Range;
}

export interface DiagnosticSuppressionContext {
    readonly sourceUri: string;
    readonly unitUri: string;
}

export interface RejectedDiagnosticSuppressionRule {
    readonly index: number;
    readonly reason: 'unknown-code' | 'invalid-source' | 'invalid-unit' | 'invalid-occurrence' | 'invalid-range';
}

function comparePosition(a: Position, b: Position): number {
    return a.line - b.line || a.character - b.character;
}

function validPosition(position: Position | undefined): boolean {
    return !!position && Number.isSafeInteger(position.line) && position.line >= 0
        && Number.isSafeInteger(position.character) && position.character >= 0;
}

function nonempty(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

function rejection(rule: DiagnosticSuppressionRule): RejectedDiagnosticSuppressionRule['reason'] | undefined {
    if (!isKnownDiagnosticCode(rule.code)) return 'unknown-code';
    if (!nonempty(rule.sourceUri)) return 'invalid-source';
    if (rule.unitUri !== undefined && !nonempty(rule.unitUri)) return 'invalid-unit';
    if (rule.occurrenceId !== undefined && (!rule.unitUri
        || (rule.occurrenceId === null ? rule.sourceUri !== rule.unitUri : !nonempty(rule.occurrenceId)))) {
        return 'invalid-occurrence';
    }
    if (rule.range !== undefined && (!rule.range || !validPosition(rule.range.start)
        || !validPosition(rule.range.end) || comparePosition(rule.range.start, rule.range.end) >= 0)) {
        return 'invalid-range';
    }
    return undefined;
}

/** Immutable, presentation-only snapshot. Invalid normalized rules are ignored
 * individually and reported to their caller; settings/comment feedback belongs
 * to the corresponding adapter. The actual severity is always checked here.
 */
export class DiagnosticSuppressionPolicy {
    private readonly bySource = new Map<string, DiagnosticSuppressionRule[]>();
    readonly rejectedRules: readonly RejectedDiagnosticSuppressionRule[];

    constructor(rules: readonly DiagnosticSuppressionRule[] = []) {
        const rejected: RejectedDiagnosticSuppressionRule[] = [];
        for (const [index, rule] of rules.entries()) {
            const reason = rejection(rule);
            if (reason) {
                rejected.push({ index, reason });
                continue;
            }
            const snapshot = { ...rule, ...(rule.range && { range: {
                start: { ...rule.range.start }, end: { ...rule.range.end }
            } }) };
            let list = this.bySource.get(rule.sourceUri);
            if (!list) this.bySource.set(rule.sourceUri, list = []);
            list.push(snapshot);
        }
        this.rejectedRules = rejected;
    }

    /** Exact source keys whose rule snapshots differ. Rule order may cause a
     * conservative refresh, but never a missed publication. */
    changedSourcesFrom(previous: DiagnosticSuppressionPolicy): ReadonlySet<string> {
        const sources = new Set([...previous.bySource.keys(), ...this.bySource.keys()]);
        for (const source of sources) {
            if (JSON.stringify(this.bySource.get(source)) === JSON.stringify(previous.bySource.get(source))) {
                sources.delete(source);
            }
        }
        return sources;
    }

    suppresses(context: DiagnosticSuppressionContext, diagnostic: MappedDiagnostic): boolean {
        if (diagnostic.severity !== DiagnosticSeverity.Warning || typeof diagnostic.code !== 'string') return false;
        const rules = this.bySource.get(context.sourceUri);
        return rules?.some(rule => rule.code === diagnostic.code
            && (rule.unitUri === undefined || rule.unitUri === context.unitUri)
            && (rule.occurrenceId === undefined || (rule.occurrenceId === null
                ? context.sourceUri === context.unitUri && diagnostic.includeOccurrenceId === undefined
                : rule.occurrenceId === diagnostic.includeOccurrenceId))
            && (rule.range === undefined || (comparePosition(rule.range.start, diagnostic.range.start) <= 0
                && comparePosition(diagnostic.range.start, rule.range.end) < 0))) ?? false;
    }
}

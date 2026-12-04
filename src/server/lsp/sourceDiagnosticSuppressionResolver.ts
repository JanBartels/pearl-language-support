// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DiagnosticSeverity } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import type { Location } from '../core/location';
import type { Span } from '../core/span';
import type { Source } from '../source/source';
import type { SourceSyntaxSite } from '../source/sourceSyntaxSite';
import type { AnalysisResult } from '../validation/analysisResult';
import { PreprocDiagnosticCode } from '../preproc/preprocDiagnosticCode';
import { Severity } from '../core/severity';
import { DiagnosticSuppressionPolicy, isKnownDiagnosticCode, type DiagnosticSuppressionRule } from './diagnosticSuppressionPolicy';
import type { MappedDiagnostic } from './diagnosticMapper';
import { LspDiagnosticCode } from './lspDiagnosticCode';

interface OffsetRule { readonly code: string; readonly span: Span; }
interface Directive { readonly action: 'disable' | 'enable' | 'disable-next' | 'disable-next-line'; readonly codes: readonly string[]; }
interface Resolution {
    readonly policy: DiagnosticSuppressionPolicy;
    /** LSP-only feedback, separate from the complete compiler ProblemCollection. */
    readonly diagnostics: ReadonlyMap<string, readonly MappedDiagnostic[]>;
}

function commentBody(location: Location): string | undefined {
    const text = location.source.getText(location.span);
    if (text.startsWith('!') && !text.startsWith('!:')) return text.slice(1).trim();
    if (text.startsWith('/*') && text.endsWith('*/')) return text.slice(2, -2).trim();
    return undefined;
}

function parseDirective(body: string): Directive | undefined {
    const match = /^pearl-lsp:\s*(disable-next-line|disable-next|disable|enable)\s+([^]+)$/.exec(body);
    if (!match) return undefined;
    const codes = match[2]!.split(',').map(code => code.trim());
    if (codes.some(code => !code || /\s/.test(code))) return undefined;
    return { action: match[1] as Directive['action'], codes: [...new Set(codes)] };
}

/** Physical EOLs, including standalone CR and CRLF, not expanded text. */
function afterLine(text: string, from: number): number | undefined {
    for (let i = from; i < text.length; i++) {
        if (text[i] === '\n') return i + 1;
        if (text[i] === '\r') return i + (text[i + 1] === '\n' ? 2 : 1);
    }
    return undefined;
}

function nextLine(source: Source, afterComment: number): Span | undefined {
    const start = afterLine(source.text, afterComment);
    if (start === undefined || start === source.length) return undefined;
    return { start, end: afterLine(source.text, start) ?? source.length };
}

/** Only whitespace and proven active, physical comments may intervene. Do not
 * jump over unparsed/recovered tokens, inactive directives or scope delimiters. */
function nextTarget(source: Source, afterComment: number,
    comments: ReadonlyMap<number, number>, targets: ReadonlyMap<number, readonly SourceSyntaxSite[]>): Span | undefined {
    let offset = afterComment;
    while (offset < source.length) {
        const end = comments.get(offset);
        if (end !== undefined && end > offset) { offset = end; continue; }
        if (/\s/.test(source.text[offset]!)) { offset++; continue; }
        break;
    }
    const matches = targets.get(offset);
    if (!matches?.length) return undefined;
    // A directive is a single frame, even when it also introduces an AST node.
    const directives = matches.filter(site => site.kind === 'directive');
    const candidates = directives.length ? directives : matches;
    // Nested grammar captures with a shared start must target the outermost
    // complete production. Identical ranges are harmless duplicate metadata.
    return candidates.reduce((span, site) => site.location.span.end > span.end
        ? site.location.span : span, candidates[0]!.location.span);
}

/** Source rules are derived exclusively from the committed analysis snapshot.
 * No lexer, parser, file read, live document or selected editor context here. */
export function resolveSourceDiagnosticSuppression(result: AnalysisResult): Resolution {
    const unitUri = result.rootAnalysis.source.uri;
    const root = result.rootAnalysis.source;
    const groups = new Map<Source, SourceSyntaxSite[]>();
    const occurrences = new Map<Source, string[]>();
    for (const occurrence of result.includeOccurrences) {
        if (!occurrence.source) continue;
        let ids = occurrences.get(occurrence.source);
        if (!ids) occurrences.set(occurrence.source, ids = []);
        ids.push(occurrence.id);
    }
    for (const site of result.rootAnalysis.sourceSyntax) {
        const source = site.location.source;
        let group = groups.get(source);
        if (!group) groups.set(source, group = []);
        group.push(site);
    }
    const rules: DiagnosticSuppressionRule[] = [];
    const offsetRules = new Map<Source, OffsetRule[]>();
    const diagnostics = new Map<string, MappedDiagnostic[]>();
    const documents = new Map<Source, TextDocument>();
    const document = (source: Source): TextDocument => {
        let doc = documents.get(source);
        if (!doc) documents.set(source, doc = TextDocument.create(source.uri, 'pearl', 0, source.text));
        return doc;
    };
    for (const [source, sites] of groups) {
        const ids = occurrences.get(source) ?? [];
        const occurrenceId = source === root && ids.length === 0 ? null : ids.length === 1 ? ids[0] : undefined;
        if (occurrenceId === undefined) continue; // ambiguous provenance: fail closed
        const comments = new Map<number, number>();
        const targets = new Map<number, SourceSyntaxSite[]>();
        const directives: { location: Location; body: string }[] = [];
        for (const site of sites) {
            const { location, kind } = site;
            if (kind === 'comment') {
                if (comments.has(location.span.start)) continue;
                comments.set(location.span.start, location.span.end);
                const body = commentBody(location);
                if (body && /^pearl-lsp\b/.test(body)) directives.push({ location, body });
            } else {
                let sameStart = targets.get(location.span.start);
                if (!sameStart) targets.set(location.span.start, sameStart = []);
                sameStart.push(site);
            }
        }
        if (!directives.length) continue;
        const doc = document(source);
        const range = (span: Span) => ({ start: doc.positionAt(span.start), end: doc.positionAt(span.end) });
        const report = (location: Location, code: LspDiagnosticCode, message: string): void => {
            let list = diagnostics.get(source.uri);
            if (!list) diagnostics.set(source.uri, list = []);
            list.push({ code, message, source: 'pearl-lsp', severity: DiagnosticSeverity.Error,
                range: range(location.span), ...(occurrenceId === null ? {} : { includeOccurrenceId: occurrenceId }) });
        };
        const local: OffsetRule[] = [];
        const add = (code: string, span: Span): void => {
            if (span.start >= span.end) return;
            local.push({ code, span });
            // Legacy unused-macro warnings aggregate all physical definitions
            // at a site in the unit. Handle those as a separate proven group.
            if (code === PreprocDiagnosticCode.UnusedMacro) return;
            rules.push({ code, sourceUri: source.uri, unitUri, occurrenceId, range: range(span) });
        };
        const disabled = new Map<string, number>();
        for (const { location, body } of directives.sort((a, b) => a.location.span.start - b.location.span.start)) {
            const directive = parseDirective(body);
            if (!directive) {
                report(location, LspDiagnosticCode.InvalidSuppressionDirective,
                    'Expected pearl-lsp: disable, enable, disable-next or disable-next-line followed by a comma-separated list of diagnostic codes.');
                continue;
            }
            const codes = directive.codes.filter(code => {
                if (isKnownDiagnosticCode(code)) return true;
                report(location, LspDiagnosticCode.UnknownSuppressionCode, `Unknown diagnostic code '${code}'.`);
                return false;
            });
            if (!codes.length) continue;
            if (directive.action === 'disable') {
                for (const code of codes) if (!disabled.has(code)) disabled.set(code, location.span.end);
            } else if (directive.action === 'enable') {
                for (const code of codes) {
                    const start = disabled.get(code);
                    if (start === undefined) report(location, LspDiagnosticCode.UnmatchedSuppressionEnable,
                        `No matching disable for diagnostic code '${code}' in this source execution.`);
                    else { add(code, { start, end: location.span.start }); disabled.delete(code); }
                }
            } else {
                const span = directive.action === 'disable-next-line' ? nextLine(source, location.span.end)
                    : nextTarget(source, location.span.end, comments, targets);
                if (span) for (const code of codes) add(code, span);
                else if (directive.action === 'disable-next') report(location, LspDiagnosticCode.MissingSuppressionTarget,
                    'No complete next syntax target in this physical source execution.');
            }
        }
        for (const [code, start] of disabled) add(code, { start, end: source.length });
        offsetRules.set(source, local);
    }

    // Keep the existing raw unused-macro aggregation intact. An unscoped
    // contribution can be hidden only if every actually executed definition
    // contributing to this primary site has a proven source rule.
    const macroKey = (at: Location) => JSON.stringify([at.source.uri, at.span.start, at.span.end]);
    const macroOrigins = new Map<string, Location[]>();
    for (const definition of result.rootAnalysis.macroDefinitions) {
        const at = definition.location;
        if (!at || definition.isIncludeGuard) continue;
        const key = macroKey(at);
        let origins = macroOrigins.get(key);
        if (!origins) macroOrigins.set(key, origins = []);
        origins.push(at);
    }
    if (offsetRules.size) for (const problem of result.problems) {
        if (problem.code !== PreprocDiagnosticCode.UnusedMacro || problem.severity !== Severity.Warning) continue;
        const at = problem.location;
        const origins = macroOrigins.get(macroKey(at));
        if (!origins?.length || !origins.every(origin => offsetRules.get(origin.source)?.some(rule =>
            rule.code === PreprocDiagnosticCode.UnusedMacro && rule.span.start <= origin.span.start
            && origin.span.start < rule.span.end))) continue;
        const doc = document(at.source);
        rules.push({ code: PreprocDiagnosticCode.UnusedMacro, sourceUri: at.source.uri, unitUri,
            range: { start: doc.positionAt(at.span.start), end: doc.positionAt(at.span.end) } });
    }
    return { policy: new DiagnosticSuppressionPolicy(rules), diagnostics };
}

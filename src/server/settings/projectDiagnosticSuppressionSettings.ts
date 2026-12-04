// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import * as path from 'node:path';
import { SemanticDiagnosticCode } from '../semantic/semanticDiagnostic';
import { filePathFromUri, isFileUri, uriFromFilePath } from '../utility/uriUtils';
import { DiagnosticSuppressionPolicy, isKnownDiagnosticCode, type DiagnosticSuppressionRule } from '../lsp/diagnosticSuppressionPolicy';
import { diagnosticSuppressionConfigurationSection, disableUnusedSymbolConfigurationSection, disableCharTruncationConfigurationSection } from '../../shared/diagnosticSuppressionConfigurationProtocol';

interface FilePattern {
    readonly segments: readonly (string | undefined)[]; // undefined = globstar
}
interface ProjectRule {
    readonly codes: readonly string[];
    readonly files?: readonly FilePattern[];
}
interface SettingsIssue {
    readonly message: string;
}

/** A deliberately small, platform-independent glob grammar. A globstar is a
 * complete segment and matches zero or more segments. No regex syntax, absolute
 * paths, parent traversal, character classes or brace expansion. */
function compilePattern(value: unknown): FilePattern | undefined {
    if (typeof value !== 'string' || value.length === 0 || /[\\:\[\]{}\x00-\x1f]/.test(value)) return undefined;
    const segments = value.split('/');
    if (segments.some(s => !s || s === '.' || s === '..' || (s !== '**' && s.includes('**')))) return undefined;
    return { segments: segments.map(s => s === '**' ? undefined : s) };
}

/** Match one segment without regex backtracking or interpreting punctuation. */
function matchesSegment(pattern: string, value: string): boolean {
    const chars = [...value];
    let reachable = new Set([0]);
    for (const token of pattern) {
        const next = new Set<number>();
        if (token === '*') {
            if (reachable.size) {
                const start = Math.min(...reachable);
                for (let i = start; i <= chars.length; i++) next.add(i);
            }
        } else {
            for (const i of reachable) if (i < chars.length && (token === '?' || token === chars[i])) next.add(i + 1);
        }
        reachable = next;
    }
    return reachable.has(chars.length);
}

function matches(pattern: FilePattern, relative: string): boolean {
    const parts = relative.split('/');
    // Dynamic programming: globstars may consume zero or more whole segments.
    let reachable = new Set([0]);
    for (const segment of pattern.segments) {
        const next = new Set<number>();
        if (segment === undefined) {
            if (reachable.size) {
                const start = Math.min(...reachable);
                for (let i = start; i <= parts.length; i++) next.add(i);
            }
        } else {
            for (const i of reachable) if (i < parts.length && matchesSegment(segment, parts[i]!)) next.add(i + 1);
        }
        reachable = next;
    }
    return reachable.has(parts.length);
}

export function parseProjectDiagnosticSuppression(value: unknown): {
    readonly rules: readonly ProjectRule[]; readonly issues: readonly SettingsIssue[];
} {
    const rules: ProjectRule[] = [];
    const issues: SettingsIssue[] = [];
    if (value === undefined || value === null) return { rules, issues };
    if (!Array.isArray(value)) return { rules, issues: [{ message: 'Expected an array of suppression rules.' }] };
    for (const [index, raw] of value.entries()) {
        const issue = (message: string) => issues.push({ message: `Rule ${index + 1}: ${message}` });
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { issue('Expected an object.'); continue; }
        if (Object.keys(raw).some(k => k !== 'codes' && k !== 'files')) { issue('Unknown property; rule ignored.'); continue; }
        if (!Array.isArray(raw.codes) || !raw.codes.length || raw.codes.some((c: unknown) => typeof c !== 'string')) {
            issue('Expected a non-empty array of exact diagnostic codes.'); continue;
        }
        const codes: string[] = [];
        for (const code of raw.codes as string[]) {
            if (!isKnownDiagnosticCode(code)) issue(`Unknown diagnostic code ${JSON.stringify(code)}.`);
            else if (!codes.includes(code)) codes.push(code);
        }
        let files: FilePattern[] | undefined;
        if (Object.prototype.hasOwnProperty.call(raw, 'files')) {
            if (!Array.isArray(raw.files) || !raw.files.length) { issue('Expected a non-empty array of file patterns; rule ignored.'); continue; }
            files = [];
            for (const entry of raw.files as unknown[]) {
                const pattern = compilePattern(entry);
                if (!pattern) { issue(`Invalid relative file pattern ${JSON.stringify(entry)}; rule ignored.`); files = undefined; break; }
                files.push(pattern);
            }
            if (!files) continue;
        }
        if (codes.length) rules.push({ codes, ...(files && { files }) });
    }
    return { rules, issues };
}

interface Scope {
    readonly root?: string;
    readonly rules: readonly ProjectRule[];
}

/** Settings belong to the deepest containing physical workspace folder, never
 * to the including unit. No relative glob can match an external source. */
export class ProjectDiagnosticSuppressionSettings {
    constructor(private readonly scopes: readonly Scope[] = []) {}

    rulesForSources(sourceUris: Iterable<string>): DiagnosticSuppressionRule[] {
        const result: DiagnosticSuppressionRule[] = [];
        for (const sourceUri of new Set(sourceUris)) {
            if (!isFileUri(sourceUri)) continue;
            const sourcePath = filePathFromUri(sourceUri);
            if (!path.isAbsolute(sourcePath)) continue;
            let best: { scope: Scope; relative: string } | undefined;
            for (const scope of this.scopes) {
                if (scope.root === undefined) continue;
                const relative = path.relative(scope.root, sourcePath);
                if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
                if (!best || scope.root.length > best.scope.root!.length) {
                    best = { scope, relative: relative.split(path.sep).join('/') };
                }
            }
            const rules = best?.scope.rules ?? this.scopes.find(scope => scope.root === undefined)?.rules ?? [];
            const codes = new Set<string>();
            for (const rule of rules) {
                if (!rule.files || (best && rule.files.some(pattern => matches(pattern, best!.relative)))) {
                    for (const code of rule.codes) codes.add(code);
                }
            }
            for (const code of codes) result.push({ code, sourceUri });
        }
        return result;
    }
}

/** Latest refresh wins, including late failures. A failing scope is empty
 * (fail open: show diagnostics), while valid sibling scopes remain usable. */
export class ProjectDiagnosticSuppressionController {
    private generation = 0;
    private settings = new ProjectDiagnosticSuppressionSettings();
    private signature = '[]';
    private lastSources: ReadonlySet<string> | undefined;
    private rootsSignature: string | undefined;
    private stopped = false;

    constructor(
        private readonly read: (folderUri?: string) => Promise<unknown>,
        private readonly knownSources: () => Iterable<string>,
        private readonly apply: (policy: DiagnosticSuppressionPolicy) => void,
        private readonly report: (message: string) => void,
        private readonly readDisableUnusedSymbol: (folderUri?: string) => Promise<unknown> = async () => false,
        private readonly readDisableCharTruncation: (folderUri?: string) => Promise<unknown> = async () => false
    ) {}

    async refresh(workspaceRoots: readonly string[]): Promise<void> {
        if (this.stopped) return;
        const generation = ++this.generation;
        const roots = [...new Set(workspaceRoots.map(root => path.resolve(root)))];
        const rootsSignature = JSON.stringify([...roots].sort());
        // Do not temporarily inherit rules from a removed or newly nested folder.
        if (this.rootsSignature !== undefined && rootsSignature !== this.rootsSignature) {
            this.settings = new ProjectDiagnosticSuppressionSettings();
            this.lastSources = undefined;
            this.updateSources();
        }
        this.rootsSignature = rootsSignature;
        const targets: (string | undefined)[] = roots.length ? roots : [undefined];
        const loaded = await Promise.all(targets.map(async root => {
            const scope = root === undefined ? undefined : uriFromFilePath(root);
            // All three settings are independent. Only an explicit true adds
            // a whole-scope rule for a boolean convenience setting.
            const switches = [
                { section: disableUnusedSymbolConfigurationSection, code: SemanticDiagnosticCode.UnusedSymbol, read: this.readDisableUnusedSymbol },
                { section: disableCharTruncationConfigurationSection, code: SemanticDiagnosticCode.PossibleCharacterTruncation, read: this.readDisableCharTruncation }
            ];
            const [suppression, ...values] = await Promise.allSettled([
                Promise.resolve().then(() => this.read(scope)),
                ...switches.map(setting => Promise.resolve().then(() => setting.read(scope)))
            ] as const);
            const rules: ProjectRule[] = [];
            const issues: string[] = [];
            if (suppression.status === 'fulfilled') {
                const parsed = parseProjectDiagnosticSuppression(suppression.value);
                rules.push(...parsed.rules);
                issues.push(...parsed.issues.map(i => `${diagnosticSuppressionConfigurationSection}: ${i.message}`));
            } else issues.push(`${diagnosticSuppressionConfigurationSection}: Could not read setting: ${String(suppression.reason)}`);
            for (const [index, setting] of switches.entries()) {
                const value = values[index]!;
                if (value.status === 'fulfilled') {
                    if (value.value === true) rules.push({ codes: [setting.code] });
                    else if (value.value !== false && value.value !== undefined) {
                        issues.push(`${setting.section}: Expected a boolean; warning remains enabled.`);
                    }
                } else issues.push(`${setting.section}: Could not read setting: ${String(value.reason)}`);
            }
            return { root, rules, issues };
        }));
        if (this.stopped || generation !== this.generation) return;
        this.lastSources = undefined;
        this.settings = new ProjectDiagnosticSuppressionSettings(loaded.map(({ root, rules }) => ({
            ...(root === undefined ? {} : { root }), rules
        })));
        for (const { root, issues } of loaded) for (const issue of issues) {
            this.report(`(${root ?? 'no workspace'}): ${issue}`);
        }
        this.updateSources();
    }

    /** Called before publishing a new analysis, so its first publication already
     * uses matching rules when the configuration snapshot is available. */
    updateSources(incoming: Iterable<string> = []): void {
        if (this.stopped) return;
        const sources = new Set([...this.knownSources(), ...incoming]);
        if (this.lastSources?.size === sources.size && [...sources].every(uri => this.lastSources!.has(uri))) return;
        this.lastSources = sources;
        const rules = this.settings.rulesForSources(sources);
        rules.sort((a, b) => a.sourceUri.localeCompare(b.sourceUri) || a.code.localeCompare(b.code));
        const signature = JSON.stringify(rules);
        if (signature === this.signature) return;
        this.signature = signature;
        this.apply(new DiagnosticSuppressionPolicy(rules));
    }

    dispose(): void { this.stopped = true; this.generation++; }
}

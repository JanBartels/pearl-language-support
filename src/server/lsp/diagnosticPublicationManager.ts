// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DiagnosticSeverity, DiagnosticTag, type Diagnostic } from 'vscode-languageserver/node';
import type { IncludeOccurrence } from '../preproc/includeOccurrence';
import type { MappedDiagnostic } from './diagnosticMapper';
import { SemanticDiagnosticCode } from '../semantic/semanticDiagnostic';
import { PreprocDiagnosticCode } from '../preproc/preprocDiagnosticCode';
import { DiagnosticSuppressionPolicy } from './diagnosticSuppressionPolicy';
import { UNUSED_MACRO_DIAGNOSTIC_CODE } from '../preproc/unusedMacroAnalyzer';
import { unusedDiagnosticSite, type CrossUnitUnusedFact } from './crossUnitUnusedFacts';

interface UnitDiagnostics {
    /** Source files participating in this translation unit. */
    readonly sources: ReadonlySet<string>;
    /** A missing entry means that this source has no diagnostics in this unit. */
    readonly diagnostics: ReadonlyMap<string, readonly MappedDiagnostic[]>;
    readonly occurrences: ReadonlyMap<string, ReadonlySet<string>>;
    readonly occurrenceOrder: ReadonlyMap<string, readonly string[]>;
    /** Immutable presentation evidence for known physical declarations. */
    readonly unusedFacts: readonly CrossUnitUnusedFact[];
    readonly identitiesByWarningSite: ReadonlyMap<string, ReadonlySet<string>>;
    /** Source rules belong to this committed analysis, never to editor selection. */
    readonly sourceSuppressionPolicy: DiagnosticSuppressionPolicy | undefined;
}

interface DiagnosticContribution {
    readonly diagnostic: MappedDiagnostic;
    readonly unitUri: string;
    readonly occurrenceId?: string;
}

/**
 * LSP-side owner of diagnostics, independently of editor include selection.
 *
 * Every translation unit is analyzed and its diagnostics retained. For a
 * multiply included source, a non-selected editor receives a project-wide
 * overview instead of an arbitrary interpretation. Errors remain visible in
 * that overview even after an include context is selected; context-specific
 * warnings and hints follow the selected execution. This is a deliberate
 * compromise of LSP's single publishDiagnostics list per physical URI.
 *
 * The independent compiler results are never combined into one semantic
 * analysis. Only the resulting diagnostics are assembled for publication.
 */
export class DiagnosticPublicationManager {
    private readonly units = new Map<string, UnitDiagnostics>();
    private readonly selectedUnitBySource = new Map<string, string>();
    /** Separate explicit user choice from an automatically inferred sole owner. */
    private readonly explicitSelections = new Set<string>();
    private readonly selectedOccurrenceBySource = new Map<string, string>();
    private readonly lastSent = new Map<string, readonly Diagnostic[]>();
    private readonly usedIdentitiesBySource = new Map<string, ReadonlySet<string>>();
    private suppressionPolicy = new DiagnosticSuppressionPolicy();

    constructor(
        private readonly send: (uri: string, diagnostics: Diagnostic[]) => void
    ) {}

    /** Replace one unit's complete diagnostic result. */
    publish(
        unitUri: string,
        diagnostics: ReadonlyMap<string, readonly MappedDiagnostic[]>,
        sourceUris: Iterable<string> = [],
        includeOccurrences: readonly IncludeOccurrence[] = [],
        unusedFacts: readonly CrossUnitUnusedFact[] = [],
        sourceSuppressionPolicy?: DiagnosticSuppressionPolicy
    ): void {
        const previous = this.units.get(unitUri);
        const sources = new Set<string>([unitUri, ...sourceUris]);
        const snapshot = new Map<string, readonly MappedDiagnostic[]>();
        const occurrences = new Map<string, Set<string>>();
        const occurrenceOrder = new Map<string, string[]>();
        for (const occurrence of includeOccurrences) {
            let ids = occurrences.get(occurrence.sourceUri);
            if (!ids) {
                ids = new Set<string>();
                occurrences.set(occurrence.sourceUri, ids);
                occurrenceOrder.set(occurrence.sourceUri, []);
            }
            if (!ids.has(occurrence.id)) {
                ids.add(occurrence.id);
                occurrenceOrder.get(occurrence.sourceUri)!.push(occurrence.id);
            }
        }
        for (const [uri, items] of diagnostics) {
            sources.add(uri);
            snapshot.set(uri, [...items]);
        }
        const identitiesByWarningSite = new Map<string, Set<string>>();
        for (const fact of unusedFacts) {
            if (!sources.has(fact.sourceUri)) continue;
            let identities = identitiesByWarningSite.get(fact.diagnosticSite);
            if (!identities) {
                identities = new Set<string>();
                identitiesByWarningSite.set(fact.diagnosticSite, identities);
            }
            identities.add(fact.identity);
        }
        this.units.set(unitUri, { sources, diagnostics: snapshot, occurrences, occurrenceOrder,
            unusedFacts: [...unusedFacts], identitiesByWarningSite, sourceSuppressionPolicy });

        // A removed include is still affected, even if no current unit owns it.
        const affected = new Set<string>([...(previous?.sources ?? []), ...sources]);
        for (const sourceUri of affected) {
            this.updateUsedIdentities(sourceUri);
            this.refreshSource(sourceUri, unitUri);
        }
    }

    /** All physical sources in committed unit results, including those without diagnostics. */
    getKnownSourceUris(): string[] {
        const sources = new Set<string>();
        for (const unit of this.units.values()) for (const uri of unit.sources) sources.add(uri);
        return [...sources];
    }

    /** Replace project/file rules and republish retained results, without analysis. */
    setSuppressionPolicy(policy: DiagnosticSuppressionPolicy): void {
        const changed = policy.changedSourcesFrom(this.suppressionPolicy);
        this.suppressionPolicy = policy;
        if (changed.size === 0) return;
        for (const sourceUri of this.getKnownSourceUris()) {
            if (changed.has(sourceUri)) this.refreshSource(sourceUri);
        }
    }

    /** Select the editor's execution, without suppressing other units' errors. */
    selectContext(sourceUri: string, unitUri: string, occurrenceId?: string): boolean {
        const unit = this.units.get(unitUri);
        if (!unit?.sources.has(sourceUri)) return false;
        if (occurrenceId !== undefined && !unit.occurrences.get(sourceUri)?.has(occurrenceId)) {
            return false;
        }
        this.selectedUnitBySource.set(sourceUri, unitUri);
        this.explicitSelections.add(sourceUri);
        if (occurrenceId === undefined) this.selectedOccurrenceBySource.delete(sourceUri);
        else this.selectedOccurrenceBySource.set(sourceUri, occurrenceId);
        this.publishForSource(sourceUri, this.visibleDiagnostics(sourceUri, unitUri), true);
        return true;
    }

    /** Remove a translation unit, retaining contributions from other units. */
    removeUnit(unitUri: string): void {
        const previous = this.units.get(unitUri);
        if (!previous) return;
        this.units.delete(unitUri);
        for (const sourceUri of previous.sources) {
            this.updateUsedIdentities(sourceUri);
            this.refreshSource(sourceUri);
        }
    }

    /** Diagnostics belonging to the selected execution, without LSP-private fields. */
    private visibleDiagnostics(sourceUri: string, unitUri: string): Diagnostic[] {
        const unit = this.units.get(unitUri)!;
        const occurrenceIds = unit.occurrences.get(sourceUri);
        const preferred = this.selectedOccurrenceBySource.get(sourceUri);
        const currentOccurrence = preferred !== undefined
            ? (occurrenceIds?.has(preferred) ? preferred : undefined)
            : occurrenceIds?.size === 1 ? [...occurrenceIds][0] : undefined;
        return (unit.diagnostics.get(sourceUri) ?? [])
            .filter(diagnostic => !this.isProjectUsedDeclaration(sourceUri, unitUri, diagnostic))
            .filter(diagnostic => diagnostic.includeOccurrenceId === undefined
                || diagnostic.includeOccurrenceId === currentOccurrence)
            .flatMap(diagnostic => {
                const plain = this.presentContribution(sourceUri, unitUri, diagnostic, true);
                return plain ? [plain] : [];
            });
    }

    /** A replacement Hint is created only after the existing Used/selection
     * checks, and only in a view which previously retained Unnecessary.
     * It never becomes a stored contribution or a project-wide warning origin.
     */
    private presentContribution(
        sourceUri: string, unitUri: string, mapped: MappedDiagnostic, preserveDimming: boolean
    ): Diagnostic | undefined {
        const { includeOccurrenceId: _unused, ...diagnostic } = mapped;
        const context = { sourceUri, unitUri };
        if (!this.suppressionPolicy.suppresses(context, mapped)
            && !this.units.get(unitUri)?.sourceSuppressionPolicy?.suppresses(context, mapped)) {
            return diagnostic;
        }
        return preserveDimming && diagnostic.tags?.includes(DiagnosticTag.Unnecessary)
            ? { ...diagnostic, severity: DiagnosticSeverity.Hint }
            : undefined;
    }

    /**
     * Project-wide diagnostics before an explicit choice. Inactive-region
     * hints are intentionally excluded: merging them would dim code which is
     * active in another execution. All real problems remain visible.
     */
    private overviewDiagnostics(sourceUri: string): Diagnostic[] {
        return this.collectAcrossUnits(sourceUri, () => true);
    }

    private collectAcrossUnits(
        sourceUri: string,
        accept: (contribution: DiagnosticContribution) => boolean
    ): Diagnostic[] {
        const contributions: DiagnosticContribution[] = [];
        for (const [unitUri, unit] of this.units) {
            for (const diagnostic of unit.diagnostics.get(sourceUri) ?? []) {
                // Inactivity markers must never dim a physical header in the
                // project overview. Actual warnings tagged Unnecessary are
                // still useful there, but without that visual dimming tag.
                if (diagnostic.severity === DiagnosticSeverity.Hint
                    && (diagnostic.code === PreprocDiagnosticCode.InactiveCode
                        || diagnostic.code === PreprocDiagnosticCode.InactiveCompilerCode)) continue;
                if (this.isProjectUsedDeclaration(sourceUri, unitUri, diagnostic)) continue;
                const contribution = { diagnostic, unitUri, occurrenceId: diagnostic.includeOccurrenceId };
                if (accept(contribution)) contributions.push(contribution);
            }
        }
        const multipleContexts = this.contextCount(sourceUri) > 1;
        const groups = new Map<string, { diagnostic: Diagnostic; origins: Set<string> }>();
        for (const contribution of contributions) {
            const unscoped = this.presentContribution(sourceUri, contribution.unitUri,
                contribution.diagnostic, false);
            if (!unscoped) continue;
            let plain: Diagnostic = unscoped;
            if (unscoped.tags?.includes(DiagnosticTag.Unnecessary)) {
                const { tags: _unusedTags, ...withoutTags } = unscoped;
                const remaining = unscoped.tags.filter(t => t !== DiagnosticTag.Unnecessary);
                plain = remaining.length ? { ...withoutTags, tags: remaining } : withoutTags;
            }
            const key = JSON.stringify(plain);
            let group = groups.get(key);
            if (!group) {
                group = { diagnostic: plain, origins: new Set<string>() };
                groups.set(key, group);
            }
            group.origins.add(this.originLabel(sourceUri, contribution));
        }
        return [...groups.values()].map(({ diagnostic, origins }) => {
            if (!multipleContexts) return diagnostic;

            // Keep the actual problem readable in the Problems view. A large
            // shared include may have dozens of origins, so do not prepend
            // their names to every diagnostic or create one related entry per
            // origin. The full provenance remains available on demand.
            const orderedOrigins = [...origins].sort();
            const count = orderedOrigins.length;
            return {
                ...diagnostic,
                message: `${diagnostic.message} (${count} ${count === 1 ? 'context' : 'contexts'})`,
                relatedInformation: [
                    ...(diagnostic.relatedInformation ?? []),
                    {
                        location: { uri: sourceUri, range: diagnostic.range },
                        message: `Affected contexts: ${orderedOrigins.join(', ')}`
                    }
                ]
            };
        });
    }

    /** Recompute only when a committed unit is replaced or removed. */
    private updateUsedIdentities(sourceUri: string): void {
        const used = new Set<string>();
        for (const unit of this.units.values()) {
            if (!unit.sources.has(sourceUri)) continue;
            for (const fact of unit.unusedFacts) {
                if (fact.sourceUri === sourceUri && fact.used) used.add(fact.identity);
            }
        }
        if (used.size) this.usedIdentitiesBySource.set(sourceUri, used);
        else this.usedIdentitiesBySource.delete(sourceUri);
    }

    /**
     * Only unused diagnostics at a proven, unambiguous physical declaration
     * site may be suppressed. No inference from translated message text,
     * diagnostic tags, or symbol spelling alone is permitted.
     *
     * The independent compiler results remain unaltered, including the
     * context-specific warnings used for internal semantic analysis.
     */
    private isProjectUsedDeclaration(
        sourceUri: string, unitUri: string, diagnostic: MappedDiagnostic
    ): boolean {
        if (sourceUri === unitUri || diagnostic.severity !== DiagnosticSeverity.Warning) return false;
        const code = diagnostic.code;
        if (code !== SemanticDiagnosticCode.UnusedSymbol
            && code !== UNUSED_MACRO_DIAGNOSTIC_CODE) return false;
        const unit = this.units.get(unitUri);
        if (!unit) return false;
        const site = unusedDiagnosticSite(sourceUri, code, diagnostic.range);
        const identities = unit.identitiesByWarningSite.get(site);
        if (!identities || identities.size !== 1) return false;
        return this.usedIdentitiesBySource.get(sourceUri)?.has([...identities][0]!) === true
            && this.contextCount(sourceUri) > 1;
    }

    private contextCount(sourceUri: string): number {
        let count = 0;
        for (const unit of this.units.values()) {
            if (unit.sources.has(sourceUri)) {
                count += unit.occurrences.get(sourceUri)?.size || 1;
            }
        }
        return count;
    }

    private originLabel(sourceUri: string, contribution: DiagnosticContribution): string {
        const unit = this.units.get(contribution.unitUri)!;
        const baseName = decodeURIComponent(contribution.unitUri.split('/').at(-1) ?? contribution.unitUri);
        // Different directories may contain .P files with the same basename.
        const duplicatedName = [...this.units.keys()].some(uri => uri !== contribution.unitUri
            && decodeURIComponent(uri.split('/').at(-1) ?? uri) === baseName);
        const unitName = duplicatedName ? contribution.unitUri : baseName;
        const order = unit.occurrenceOrder.get(sourceUri);
        if (!contribution.occurrenceId || !order || order.length < 2) return unitName;
        const index = order.indexOf(contribution.occurrenceId);
        return index < 0 ? unitName : `${unitName}, Include ${index + 1}`;
    }

    private refreshSource(sourceUri: string, updatedUnitUri?: string): void {
        const previousSelection = this.selectedUnitBySource.get(sourceUri);
        let selectedUnit: string | undefined;

        // A user-selected execution remains authoritative while it exists.
        if (this.explicitSelections.has(sourceUri)) {
            const unit = previousSelection === undefined ? undefined : this.units.get(previousSelection);
            const preferred = this.selectedOccurrenceBySource.get(sourceUri);
            if (unit?.sources.has(sourceUri)
                && (preferred === undefined || unit.occurrences.get(sourceUri)?.has(preferred))) {
                selectedUnit = previousSelection;
            } else {
                this.explicitSelections.delete(sourceUri);
                this.selectedOccurrenceBySource.delete(sourceUri);
            }
        }
        if (!selectedUnit) {
            // A root's own translation unit takes precedence over a parent
            // which happens to include that same .P file.
            if (this.units.get(sourceUri)?.sources.has(sourceUri)) {
                selectedUnit = sourceUri;
            } else if (this.contextCount(sourceUri) === 1) {
                selectedUnit = [...this.units].find(([, unit]) => unit.sources.has(sourceUri))?.[0];
            }
        }
        if (!selectedUnit) {
            this.selectedUnitBySource.delete(sourceUri);
            this.selectedOccurrenceBySource.delete(sourceUri);
            this.publishForSource(sourceUri, this.overviewDiagnostics(sourceUri));
            return;
        }
        if (selectedUnit !== previousSelection) {
            this.selectedOccurrenceBySource.delete(sourceUri);
        }
        this.selectedUnitBySource.set(sourceUri, selectedUnit);
        this.publishForSource(sourceUri, this.visibleDiagnostics(sourceUri, selectedUnit),
            selectedUnit === updatedUnitUri || selectedUnit !== previousSelection);
    }

    private publishForSource(sourceUri: string, selectedDiagnostics: Diagnostic[], force = false): void {
        const unitUri = this.selectedUnitBySource.get(sourceUri);
        const combined = unitUri
            ? this.combineSelectedWithProjectErrors(sourceUri, selectedDiagnostics)
            : selectedDiagnostics;
        const last = this.lastSent.get(sourceUri);
        if (!force && last !== undefined && JSON.stringify(last) === JSON.stringify(combined)) return;
        // Closing a workspace must not retain diagnostics for files which are
        // no longer part of any translation unit.
        const stillOwned = [...this.units.values()].some(unit => unit.sources.has(sourceUri));
        if (!stillOwned && combined.length === 0) this.lastSent.delete(sourceUri);
        else this.lastSent.set(sourceUri, combined);
        this.send(sourceUri, combined);
    }

    /**
     * Publish every compiler error exactly once, irrespective of the editor's
     * selected execution. The project-wide collector groups identical errors
     * (including those also visible in the selected execution) and preserves
     * their origin labels. Only warnings, information and hints come from the
     * selected execution. Appending the old 'other errors' list to the raw
     * selected diagnostics produced duplicates with different message prefixes.
     */
    private combineSelectedWithProjectErrors(
        sourceUri: string, selectedDiagnostics: Diagnostic[]
    ): Diagnostic[] {
        const projectErrors = this.collectAcrossUnits(sourceUri,
            contribution => contribution.diagnostic.severity === DiagnosticSeverity.Error);
        const selectedNonErrors = selectedDiagnostics.filter(
            diagnostic => diagnostic.severity !== DiagnosticSeverity.Error);
        return [...projectErrors, ...selectedNonErrors];
    }
}

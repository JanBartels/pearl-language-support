// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { randomUUID } from 'node:crypto';
import type { CallHierarchyItem, CallHierarchyIncomingCall, CallHierarchyOutgoingCall,
    Position, Range, SymbolKind } from 'vscode-languageserver';
import type { DocumentRegistry } from '../utility/documentRegistry';
import type { AnalysisResult } from '../validation/analysisResult';
import type { SemanticCallable, SemanticCall, CallableIdentity } from '../semantic/semanticCallModel';
import { mapToOriginalLocation } from '../core/sourceOffset';
import { formatSemanticType } from '../documentation/semanticTypeDocumentation';
import { mapLspLocation } from './lspLocationMapper';
import { comparePositions, lookupOccurrenceGroup, AMBIGUOUS_OCCURRENCE } from './occurrenceGroupLookup';
import { lookupMacroOccurrence } from './findMacroReferences';
import { definitionNavigationContext } from './definitionNavigationContext';

// LSP SymbolKind wire values, independent of the runtime server module.
const FunctionKind: SymbolKind = 12;
const EventKind: SymbolKind = 24;
const OperatorKind: SymbolKind = 25;

type HierarchyData = {
    readonly unitUri: string;
    readonly generation: string;
    readonly ordinal: number;
};
function isHierarchyData(data: unknown): data is HierarchyData {
    if (!data || typeof data !== 'object') return false;
    const value = data as Partial<HierarchyData>;
    return typeof value.unitUri === 'string' && typeof value.generation === 'string'
        && typeof value.ordinal === 'number' && Number.isSafeInteger(value.ordinal) && value.ordinal >= 0;
}
interface Session {
    readonly generation: string;
    readonly ordinals: ReadonlyMap<CallableIdentity, number>;
}

/** Read-only projection. A session is tied to one committed analysis object,
 * not the editor's subsequently selected context. Weak keys do not retain
 * old compiler graphs. Ordinals have meaning only within that generation. */
export class CallHierarchyProvider {
    private readonly sessions = new WeakMap<AnalysisResult, Session>();

    constructor(private readonly registry: DocumentRegistry) {}

    prepare(uri: string, position: Position): CallHierarchyItem[] {
        const document = this.registry.get(uri);
        if (!document) return [];
        const result = this.registry.getAnalysisResultForSource(uri, document.version);
        if (!result?.rootAnalysis.semanticContext) return [];
        const analysis = result.rootAnalysis;
        const semantic = analysis.semanticContext;
        if (!semantic) return [];
        const occurrence = this.registry.getSelectedIncludeContextOption(uri, document.version)?.occurrence;
        if (this.registry.hasRepeatedSourceOccurrences(uri, document.version) && !occurrence?.source) return [];
        // Same macro precedence and cursor fallbacks as References/Highlights.
        if (lookupMacroOccurrence(analysis.macroOccurrences, uri, position, this.registry, occurrence?.source)) return [];
        const group = lookupOccurrenceGroup(analysis, uri, position, this.registry,
            undefined, occurrence?.expandedSpan, occurrence?.source);
        if (!group || group === AMBIGUOUS_OCCURRENCE) return [];
        const declaration = semantic.localSpecificationRelations.get(group.declaration)?.definition ?? group.declaration;
        const callable = semantic.calls.callable(declaration);
        if (!callable) return [];
        const item = this.item(result, callable);
        return item ? [item] : [];
    }

    incoming(item: CallHierarchyItem): CallHierarchyIncomingCall[] {
        const resolved = this.resolve(item);
        if (!resolved) return [];
        const { result, callable } = resolved;
        const index = result.rootAnalysis.semanticContext!.calls;
        const groups = this.group(index.incoming(callable.declaration), c => c.caller);
        return [...groups].flatMap(([identity, calls]) => {
            const caller = index.callable(identity);
            const from = caller && this.item(result, caller);
            if (!from) return [];
            const fromRanges = this.ranges(calls, from.uri);
            return [{ from: this.withCallDetails(from, calls, fromRanges.omitted), fromRanges: fromRanges.ranges }];
        });
    }

    outgoing(item: CallHierarchyItem): CallHierarchyOutgoingCall[] {
        const resolved = this.resolve(item);
        if (!resolved) return [];
        const { result, callable, current } = resolved;
        const index = result.rootAnalysis.semanticContext!.calls;
        const groups = this.group(index.outgoing(callable.declaration), c =>
            c.target.kind === 'static' ? c.target.declaration : undefined);
        return [...groups].flatMap(([identity, calls]) => {
            const target = index.callable(identity);
            const to = target && this.item(result, target);
            if (!to) return [];
            const fromRanges = this.ranges(calls, current.uri);
            return [{ to: this.withCallDetails(to, calls, fromRanges.omitted), fromRanges: fromRanges.ranges }];
        });
    }

    private session(result: AnalysisResult): Session {
        let session = this.sessions.get(result);
        if (!session) {
            session = { generation: randomUUID(), ordinals: new Map(
                result.rootAnalysis.semanticContext!.calls.model.callables.map((c, i) => [c.declaration, i])) };
            this.sessions.set(result, session);
        }
        return session;
    }

    private item(result: AnalysisResult, callable: SemanticCallable): CallHierarchyItem | undefined {
        const name = callable.declaration;
        const selection = name.location && mapLspLocation(name.location, this.registry);
        if (!selection) return undefined;
        const start = callable.start.location && mapLspLocation(callable.start.location, this.registry);
        const end = callable.end?.location && mapLspLocation(callable.end.location, this.registry);
        // A body can span multiple physical files. Never fabricate a range
        // across files or across two executions of the same include.
        const sameSource = (anchor: typeof name | undefined) => !!anchor?.location && !!name.location
            && mapToOriginalLocation(anchor.location).source === mapToOriginalLocation(name.location).source;
        const range = start && end && sameSource(callable.start) && sameSource(callable.end)
            && comparePositions(start.range.start, selection.range.start) <= 0
            && comparePositions(selection.range.end, end.range.end) <= 0
            ? { start: start.range.start, end: end.range.end } : selection.range;
        const session = this.session(result);
        const ordinal = session.ordinals.get(name);
        if (ordinal === undefined) return undefined;
        const data: HierarchyData = { unitUri: result.rootAnalysis.source.uri, generation: session.generation, ordinal };
        const signature = result.rootAnalysis.semanticContext!.operators.declarations.get(name);
        const label = callable.kind === 'operator' ? `OPERATOR ${name.value}` : name.value;
        let detail = callable.kind === 'task' ? 'TASK' : callable.implementation === 'interface' ? 'External interface' : 'PROC';
        if (signature) {
            detail = `(${signature.parameters.map(p => `${p.assignmentProtected ? 'INV ' : ''}${p.type ? formatSemanticType(p.type) : '?'}${p.byIdentification ? ' IDENT' : ''}`).join(', ')}) RETURNS(${signature.resultType ? formatSemanticType(signature.resultType) : '?'})`;
        }
        const context = definitionNavigationContext(result, name, selection.uri);
        if (context) {
            const executions = result.includeOccurrences.filter(o => o.sourceUri === selection.uri);
            if (executions.length > 1) detail += ` · INCLUDE ${executions.findIndex(o => o.id === context.occurrenceId) + 1}/${executions.length}`;
        }
        return { name: label, detail, kind: callable.kind === 'operator' ? OperatorKind : callable.kind === 'task' ? EventKind : FunctionKind,
            uri: selection.uri, range, selectionRange: selection.range, data };
    }

    private resolve(item: CallHierarchyItem): { result: AnalysisResult; callable: SemanticCallable; current: CallHierarchyItem } | undefined {
        if (!isHierarchyData(item?.data)) return undefined;
        const { unitUri, generation, ordinal } = item.data;
        const document = this.registry.get(unitUri);
        const result = document && this.registry.getAnalysisResult(unitUri, document.version);
        if (!result || this.sessions.get(result)?.generation !== generation) return undefined;
        const callable = result.rootAnalysis.semanticContext?.calls.model.callables[ordinal];
        const current = callable && this.item(result, callable);
        if (!callable || !current || current.uri !== item.uri || !item.selectionRange
            || comparePositions(current.selectionRange.start, item.selectionRange.start) !== 0
            || comparePositions(current.selectionRange.end, item.selectionRange.end) !== 0) return undefined;
        return { result, callable, current };
    }

    private group(calls: readonly SemanticCall[], key: (call: SemanticCall) => CallableIdentity | undefined): Map<CallableIdentity, SemanticCall[]> {
        const groups = new Map<CallableIdentity, SemanticCall[]>();
        for (const call of calls) {
            // Include known static targets even when actual parameter checking
            // failed; they remain navigable call attempts, not execution facts.
            const identity = key(call);
            if (!identity) continue;
            let group = groups.get(identity);
            if (!group) groups.set(identity, group = []);
            group.push(call);
        }
        return groups;
    }

    private ranges(calls: readonly SemanticCall[], callerUri: string): { ranges: Range[]; omitted: number } {
        const ranges = new Map<string, Range>();
        let omitted = 0;
        for (const call of calls) {
            const mapped = call.site.location && mapLspLocation(call.site.location, this.registry);
            // LSP fromRanges are relative to the caller's URI, not an INCLUDE.
            if (!mapped || mapped.uri !== callerUri) { omitted++; continue; }
            ranges.set(JSON.stringify(mapped.range), mapped.range);
        }
        return { ranges: [...ranges.values()].sort((a,b) => comparePositions(a.start,b.start) || comparePositions(a.end,b.end)), omitted };
    }

    private withCallDetails(item: CallHierarchyItem, calls: readonly SemanticCall[], omitted: number): CallHierarchyItem {
        const details: string[] = [];
        if (omitted) details.push(`${omitted} call site(s) outside caller file / unavailable`);
        const failed = calls.filter(c => c.validation === 'notAccepted').length;
        if (failed) details.push(`${failed} invalid call attempt(s)`);
        const unchecked = calls.filter(c => c.validation === 'unchecked').length;
        if (unchecked) details.push(`${unchecked} unchecked call(s)`);
        return details.length ? {...item, detail: [item.detail, ...details].filter(Boolean).join(' · ')} : item;
    }
}

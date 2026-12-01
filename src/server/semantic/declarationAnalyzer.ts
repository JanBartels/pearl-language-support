// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstKind } from '../ast/astKind';
import type { DefineDeclarationNode } from '../ast/preproc/defineDeclarationNode';
import { TypeDeclarationNode } from '../ast/problem/declarations/typeDeclarationNode';
import { DclDeclarationNode } from '../ast/problem/declarations/dclDeclarationNode';
import { DclDeclarationSentenceNode } from '../ast/problem/declarations/dclDeclarationSentenceNode';
import { ProblemDataAttributeNode } from '../ast/problem/declarations/problemDataAttributeNode';
import { DclDationAttributeNode } from '../ast/problem/declarations/dclDationAttributeNode';
import { SemaAttributeNode } from '../ast/problem/declarations/semaAttributeNode';
import { BoltAttributeNode } from '../ast/problem/declarations/boltAttributeNode';
import type { GlobalAttributeNode } from '../ast/problem/declarations/globalAttributeNode';
import type { OneIdentifierOrListNode } from '../ast/problem/identifiers/oneIdentifierOrListNode';
import { introduceSymbol } from './environment';
import type { Environment } from './environment';
import { SemanticConstantKind, SemanticInitialValueKind } from './semanticConstantValue';
import type { FixedConstantValue } from './semanticConstantValue';
import {
    DationClass,
    DationDirection,
    SemanticType,
    SemanticTypeKind
} from './semanticType';
import {
    DataObjectSymbol,
    GlobalSymbolAttribute,
    TypeSymbol
} from './symbol';
import { SymbolKind } from './symbolKind';
import { resolveSymbol, resolveSymbolInCurrentScope } from './symbolResolver';
import { dationCreationCompatible } from './dationCapabilities';
import { ScopeKind } from './scope';
import type { MutableScope, Scope } from './scope';
import { IndexedDeclaration, isDeclaredAfter } from './declarationIndex';
import type { SemanticAnalysisState } from './semanticAnalysisState';
import { checkDataDeclarationShadowing } from './declarationConflictValidator';
import type { SemanticSymbol } from './symbol';

/** Processes individual DCL and TYPE nodes, independently of AST traversal.
 * Indexing and semantic processing remain separate operations; callers must
 * supply the appropriate scope, declaration indices and visibility environment.
 */
export class DeclarationAnalyzer {
    indexDefineDeclaration(node: DefineDeclarationNode, scope: Scope, state: SemanticAnalysisState): void {
        const index = state.declarationIndex;
        const existing = index.lookupInScope(scope, node.name.value)
            ?? index.lookupInOuterScopes(scope, node.name.value,
                entry => !isDeclaredAfter(entry.name, node.name));
        if (existing) {
            state.reportDuplicateDeclaration(node.name, existing);
            return;
        }
        // SPC and label reservations are not semantic symbols. Reject known
        // prior conflicts without displacing their existing declaration.
        for (let current: Scope | undefined = scope; current; current = current.parent) {
            const reserved = index.lookupReservedName(current, node.name.value);
            if (reserved && !isDeclaredAfter(reserved, node.name)) {
                state.reportDuplicateDeclaration(node.name, { kind: SymbolKind.DataObject, name: reserved });
                return;
            }
        }
        index.index(scope, { kind: SymbolKind.DataObject, name: node.name, defineDeclaration: node });
    }

    analyzeDefineDeclaration(node: DefineDeclarationNode, environment: Environment,
        state: SemanticAnalysisState): Environment {
        const replayed = this.replayEarlyDeclaration(node, environment, state);
        if (replayed) return replayed;
        if (state.declarationIndex.lookupInScope(environment.scope, node.name.value)?.name !== node.name) {
            return environment;
        }
        const previous = resolveSymbol(environment, node.name.value);
        if (previous) {
            state.reportDuplicateDeclaration(node.name, { kind: previous.kind, name: previous.name });
            return environment;
        }
        const evaluated = state.evaluateCompilerConstantExpression(node.expression, environment, node.keyword);
        if (!evaluated) return environment;
        const symbol: DataObjectSymbol = {
            kind: SymbolKind.DataObject, name: node.name, definition: node.name,
            type: evaluated.type, assignmentProtected: true, global: undefined,
            declarationScope: environment.scope.kind
        };
        (environment.scope as MutableScope).symbols.push(symbol);
        state.bind(node.name, symbol);
        state.registerNamedConstant(symbol, evaluated.value);
        // DEFINE is initialized by its defining expression, without a DCL INIT
        // syntax attribute. Reuse the effective-initialization representation.
        state.registerInitialValues(symbol, {
            kind: SemanticInitialValueKind.Constant, values: [evaluated.value], elementCount: 1n
        });
        return introduceSymbol(environment, symbol);
    }

    analyzeEarlyDefineDeclaration(node: DefineDeclarationNode, environment: Environment,
        state: SemanticAnalysisState, operandsAvailable: boolean): Environment {
        if (!state.indexedNodes.has(node) || state.indexedNodes.get(node) !== environment.scope) {
            throw new Error('Early DEFINE analysis requires the indexed declaration.');
        }
        this.requireNewEarlyDeclaration(node, state);
        const result = operandsAvailable ? this.analyzeDefineDeclaration(node, environment, state) : environment;
        this.recordEarlyDeclaration(node, environment, result, state);
        return result;
    }

    indexTypeDeclaration(node: TypeDeclarationNode, scope: Scope, state: SemanticAnalysisState): void {
        const declaration: IndexedDeclaration = {
            kind: SymbolKind.Type,
            name: node.name
        };

        const existingDeclaration = state.declarationIndex.index(scope, declaration);

        const symbol: TypeSymbol = {
            kind: SymbolKind.Type,
            name: node.name,
            definition: node.name
        };

        state.typeSymbols.set(node, symbol);

        if (existingDeclaration) {
            if (existingDeclaration.kind === SymbolKind.Type) {
                state.reportDuplicateType(node.name, existingDeclaration);
            } else {
                state.reportDuplicateDeclaration(node.name, existingDeclaration);
            }

            return;
        }

        const existingType = state.typeIndex.index(scope, symbol);

        if (existingType) {
            throw new Error(
                `TYPE '${node.name.value}' was accepted by the declaration index but already exists in the type index.`
            );
        }

        (scope as MutableScope).symbols.push(symbol);
    }

    indexDclDeclaration(node: DclDeclarationNode, scope: Scope, state: SemanticAnalysisState): void {
        for (const sentence of node.declarations) {
            for (const identifier of sentence.identifiers.identifiers) {
                const declaration: IndexedDeclaration = { kind: SymbolKind.DataObject, name: identifier, dataSentence: sentence };
                const existing = state.declarationIndex.index(scope, declaration);

                if (existing) {
                    state.reportDuplicateDeclaration(identifier, existing);
                    continue;
                }

                state.dataDeclarationScopes.set(identifier, scope);
            }
        }
    }

    analyzeDclDeclaration(
        node: DclDeclarationNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        let current = environment;

        for (const sentence of node.declarations) {
            current = this.replayEarlyDeclaration(sentence, current, state)
                ?? this.analyzeDclDeclarationSentence(sentence, current, state);
        }

        return current;
    }

    /** The caller selects declarations whose semantic prerequisites are already
     * available. Index the whole DCL first; individual sentences can be deferred.
     * This is not a general early-analysis eligibility test. */
    analyzeEarlyDclSentence(
        node: DclDeclarationSentenceNode, environment: Environment, state: SemanticAnalysisState
    ): Environment {
        if (node.parent?.kind !== AstKind.DclDeclaration
            || !state.indexedNodes.has(node.parent)
            || state.indexedNodes.get(node.parent) !== environment.scope) {
            throw new Error('Early DCL analysis requires the indexed enclosing declaration.');
        }
        this.requireNewEarlyDeclaration(node, state);
        for (const identifier of node.identifiers.identifiers) {
            checkDataDeclarationShadowing(identifier, state);
        }
        const result = this.analyzeDclDeclarationSentence(node, environment, state);
        this.recordEarlyDeclaration(node, environment, result, state);
        return result;
    }

    analyzeEarlyTypeDeclaration(
        node: TypeDeclarationNode, environment: Environment, state: SemanticAnalysisState
    ): Environment {
        if (!state.indexedNodes.has(node) || state.indexedNodes.get(node) !== environment.scope) {
            throw new Error('Early TYPE analysis requires the indexed declaration.');
        }
        this.requireNewEarlyDeclaration(node, state);
        const result = this.analyzeTypeDeclaration(node, environment, state);
        this.recordEarlyDeclaration(node, environment, result, state);
        return result;
    }

    private requireNewEarlyDeclaration(
        node: TypeDeclarationNode | DclDeclarationSentenceNode | DefineDeclarationNode, state: SemanticAnalysisState
    ): void {
        if (state.earlyDeclarations.has(node)) throw new Error('Declaration was already analyzed early.');
    }

    private recordEarlyDeclaration(
        node: TypeDeclarationNode | DclDeclarationSentenceNode | DefineDeclarationNode,
        before: Environment, after: Environment, state: SemanticAnalysisState
    ): void {
        const symbols: SemanticSymbol[] = [];
        let current: Environment | undefined = after;
        while (current !== before) {
            if (!current || current.scope !== before.scope) {
                throw new Error('Declaration analysis did not extend its original environment.');
            }
            // Collect in reverse, preserving the order within each introduction.
            for (let i = current.introducedSymbols.length - 1; i >= 0; i--) {
                symbols.push(current.introducedSymbols[i]!);
            }
            current = current.previous;
        }
        state.earlyDeclarations.set(node, { scope: before.scope, introducedSymbols: symbols.reverse() });
    }

    private replayEarlyDeclaration(
        node: TypeDeclarationNode | DclDeclarationSentenceNode | DefineDeclarationNode,
        environment: Environment, state: SemanticAnalysisState
    ): Environment | undefined {
        const early = state.earlyDeclarations.get(node);
        if (!early) return undefined;
        if (early.scope !== environment.scope) throw new Error('Early declaration belongs to a different scope.');
        // Rebuild visibility, not semantic values. Even a failed declaration
        // (empty introductions) must not be evaluated again. A late shadowing
        // diagnostic does not retroactively change the selected source branch.
        let current = environment;
        for (const symbol of early.introducedSymbols) {
            current = introduceSymbol(current, symbol);
        }
        return current;
    }

    private analyzeDclDeclarationSentence(
        node: DclDeclarationSentenceNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (!node.attribute) {
            return environment;
        }

        switch (node.attribute.kind) {
            case AstKind.DclDationAttribute:
                return this.analyzeDationDeclaration(
                    node,
                    node.attribute as DclDationAttributeNode,
                    environment,
                    state
                );

            case AstKind.ProblemDataAttribute:
                return this.analyzeProblemDataDeclaration(
                    node,
                    node.attribute as ProblemDataAttributeNode,
                    environment,
                    state
                );

            case AstKind.SemaAttribute:
                return this.analyzeSynchronizationDeclaration(
                    node,
                    node.attribute as SemaAttributeNode,
                    { kind: SemanticTypeKind.Sema },
                    'SEMA',
                    environment,
                    state
                );

            case AstKind.BoltAttribute:
                return this.analyzeSynchronizationDeclaration(
                    node,
                    node.attribute as BoltAttributeNode,
                    { kind: SemanticTypeKind.Bolt },
                    'BOLT',
                    environment,
                    state
                );

            default:
                return environment;
        }
    }

    private analyzeDationDeclaration(
        node: DclDeclarationSentenceNode,
        attribute: DclDationAttributeNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (attribute.global && environment.scope.kind !== ScopeKind.Module) {
            state.reportGlobalDeclarationOutsideModule(attribute.global.keyword);
        }

        const direction = attribute.direction && dationDirectionFromValue(attribute.direction.value);
        const dationClass = attribute.dationClass && dationClassFromValue(attribute.dationClass.value);
        const type = direction && dationClass
            ? { kind: SemanticTypeKind.Dation as const, direction, dationClass }
            : undefined;

        // CREATED is a reference to an SPC system DATION, never to another
        // user DATION. Preserve the binding even for invalid sources so
        // Definition, Hover and Find References still point to that object.
        if (attribute.systemDation) {
            const source = resolveSymbol(environment, attribute.systemDation.value);
            if (!source) {
                state.reportUnknownIdentifier(attribute.systemDation);
            } else {
                state.bind(attribute.systemDation, source);
                if (source.kind !== SymbolKind.DataObject
                    || source.type.kind !== SemanticTypeKind.Dation
                    || !source.systemDationSpecification) {
                    state.reportInvalidDationCreationSource(attribute.systemDation);
                } else if (type && !dationCreationCompatible(type, source.type)) {
                    state.reportIncompatibleDationCreation(attribute.systemDation, source);
                }
            }
        }

        if (!type) return environment;

        return this.introduceDeclaredDataObjects(
            node.identifiers,
            type,
            false,
            globalSymbolAttribute(attribute.global),
            environment,
            state
        );
    }

    private analyzeProblemDataDeclaration(
        node: DclDeclarationSentenceNode,
        attribute: ProblemDataAttributeNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (!attribute.type) {
            return environment;
        }

        let type = state.typeResolver.resolve(attribute.type, environment);

        if (!type) {
            return environment;
        }

        if (node.dimension) {
            type = state.resolveDimensionedType(type, node.dimension, environment);

            if (!type) {
                return environment;
            }
        }

        if (attribute.global && environment.scope.kind !== ScopeKind.Module) {
            state.reportGlobalDeclarationOutsideModule(attribute.global.keyword);
        }

        // REF boundaries are intentionally not crossed: INV REF SEMA protects the
        // reference variable, not the semaphore to which it points.
        const invariantSynchronizationType = attribute.inv
            ? containedSynchronizationType(type, state) : undefined;
        if (attribute.inv && invariantSynchronizationType) {
            state.reportInvalidInvariantSynchronizationObject(attribute.inv, invariantSynchronizationType);
        } else if (attribute.inv && !attribute.initialization) {
            for (const identifier of node.identifiers.identifiers) {
                state.reportInvariantWithoutInitialization(identifier);
            }
        }

        const initialization = attribute.initialization;
        // RTOS-UH: unlike module-level ARRAY presets, a local ARRAY's
        // INIT list is allocated per declared identifier, not per element.
        // The original compiler reports "Excessive INIT-data" for the
        // observed local DCL Feld(1:3) ... INIT(11,22,33).
        const localArrayExcess = !!initialization
            && environment.scope.kind !== ScopeKind.Module
            && type.kind === SemanticTypeKind.Array
            && initialization.elements.length > node.identifiers.identifiers.length;
        if (localArrayExcess) {
            state.reportTooManyInitializationElements(initialization!.keyword,
                'lokales Feld', BigInt(node.identifiers.identifiers.length),
                initialization!.elements.length);
        }
        const resolvedInitialization = initialization && !localArrayExcess
            ? state.initializationResolver.resolve(
                initialization,
                type,
                node.identifiers.identifiers.length,
                environment
            )
            : undefined;

        if (environment.scope.kind !== ScopeKind.Module) {
            const synchronizationType = containedSynchronizationType(type, state);
            if (synchronizationType) {
                for (const identifier of node.identifiers.identifiers) {
                    state.reportLocalSynchronizationObject(identifier, synchronizationType, false);
                }
            }
        }

        return this.introduceDeclaredDataObjects(
            node.identifiers,
            type,
            attribute.inv !== undefined,
            globalSymbolAttribute(attribute.global),
            environment,
            state,
            (symbol, index, current) => {
                resolvedInitialization?.apply(symbol, index, current);
            },
            initialization !== undefined
        );
    }

    private analyzeSynchronizationDeclaration(
        node: DclDeclarationSentenceNode,
        attribute: SemaAttributeNode | BoltAttributeNode,
        baseType: SemanticType,
        typeName: 'SEMA' | 'BOLT',
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (environment.scope.kind !== ScopeKind.Module) {
            for (const identifier of node.identifiers.identifiers) {
                state.reportLocalSynchronizationObject(identifier, typeName, false);
            }
        }

        let type = baseType;

        if (node.dimension) {
            const dimensionedType = state.resolveDimensionedType(type, node.dimension, environment);

            if (!dimensionedType) {
                return environment;
            }

            type = dimensionedType;
        }

        let semaPresetValues: readonly FixedConstantValue[] | undefined;
        let semaValuesPerSymbol: number | undefined;

        if (attribute.kind === AstKind.SemaAttribute) {
            const semaAttribute = attribute as SemaAttributeNode;

            if (semaAttribute.presetKeyword) {
                // The language report permits dimensions in SEMA declarations,
                // but RTOS-UH rejects PRESET on an array (even with a matching
                // number of elements). Preserve the array symbol for LSP lookup.
                if (type.kind === SemanticTypeKind.Array) {
                    state.reportUnsupportedSemaArrayPreset(semaAttribute.presetKeyword);
                } else {
                    semaPresetValues = this.evaluateSemaPresetValues(
                        semaAttribute,
                        environment,
                        state
                    );
                    const expectedValues = BigInt(node.identifiers.identifiers.length);
                    if (BigInt(semaAttribute.presetValues.length) !== expectedValues) {
                        state.reportSemaPresetElementCount(
                            semaAttribute.presetKeyword,
                            expectedValues,
                            semaAttribute.presetValues.length
                        );
                        semaPresetValues = undefined;
                    } else {
                        semaValuesPerSymbol = 1;
                    }
                }
            }
        }

        return this.introduceDeclaredDataObjects(
            node.identifiers,
            type,
            false,
            globalSymbolAttribute(attribute.global),
            environment,
            state,
            (symbol, index) => {
                if (semaPresetValues && semaValuesPerSymbol !== undefined) {
                    const start = index * semaValuesPerSymbol;
                    state.semaPresetValues.set(
                        symbol,
                        semaPresetValues.slice(start, start + semaValuesPerSymbol)
                    );
                }
            }
        );
    }

    private evaluateSemaPresetValues(
        attribute: SemaAttributeNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): readonly FixedConstantValue[] | undefined {
        if (!attribute.presetKeyword) {
            return undefined;
        }

        const values: FixedConstantValue[] = [];
        let valid = true;

        for (const expression of attribute.presetValues) {
            const value = state.evaluateConstantFixedExpression(expression, environment);

            if (value === undefined) {
                state.reportConstantExpressionNotEvaluable(attribute.presetKeyword, 'PRESET');
                valid = false;
                continue;
            }

            if (value < BigInt(0)) {
                state.reportInvalidSemaPresetValue(attribute.presetKeyword, value);
                valid = false;
                continue;
            }

            values.push({
                kind: SemanticConstantKind.Fixed,
                value
            });
        }

        return valid ? values : undefined;
    }

    private introduceDeclaredDataObjects(
        identifiers: OneIdentifierOrListNode,
        type: SemanticType,
        assignmentProtected: boolean,
        global: GlobalSymbolAttribute | undefined,
        environment: Environment,
        state: SemanticAnalysisState,
        beforeIntroduce?: (symbol: DataObjectSymbol, index: number, current: Environment) => void,
        hasInitializationAttribute = false
    ): Environment {
        let current = environment;

        for (let index = 0; index < identifiers.identifiers.length; index++) {
            const identifier = identifiers.identifiers[index];

            if (state.rejectedDataDeclarations.has(identifier)) {
                continue;
            }

            const indexed = state.declarationIndex.lookupInScope(environment.scope, identifier.value);

            if (!indexed || indexed.name !== identifier || indexed.kind !== SymbolKind.DataObject) {
                continue;
            }

            const existing = resolveSymbolInCurrentScope(current, identifier.value);

            // RTOS-UH does not complete a data-object SPC with a later DCL.
            // A same-name symbol is a duplicate, independent of its reference target type.
            if (existing) {
                state.reportDuplicateDeclaration(identifier, { kind: existing.kind, name: existing.name });
                continue;
            }

            const symbol: DataObjectSymbol = {
                kind: SymbolKind.DataObject,
                name: identifier,
                definition: identifier,
                type,
                assignmentProtected,
                global,
                declarationScope: environment.scope.kind,
                ...(hasInitializationAttribute ? { hasInitializationAttribute: true } : {})
            };

            (environment.scope as MutableScope).symbols.push(symbol);

            state.bind(identifier, symbol);
            beforeIntroduce?.(symbol, index, current);
            current = introduceSymbol(current, symbol);
        }

        return current;
    }

    analyzeTypeDeclaration(
        node: TypeDeclarationNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        const replayed = this.replayEarlyDeclaration(node, environment, state);
        if (replayed) return replayed;
        const symbol = state.typeSymbols.get(node);

        if (!symbol) {
            throw new Error(`TYPE '${node.name.value}' was not indexed.`);
        }

        state.bind(node.name, symbol);

        const indexed = state.typeIndex.lookupInScope(environment.scope, node.name.value);

        if (indexed !== symbol) {
            /*
             * Doppelte Definition im selben Scope. Sie wurde bereits beim Indexieren erkannt und wird nicht
             * in das Environment eingeführt.
             */
            return environment;
        }

        let type: SemanticType | undefined;

        if (node.type) {
            type = state.typeResolver.resolve(node.type, environment);

            if (type && node.dimension) {
                type = state.resolveDimensionedType(type, node.dimension, environment);
            }

            if (type) {
                state.typeDefinitions.set(symbol, type);
            }
        }

        /*
         * Erst NACH der Auflösung der Definition sichtbar machen. Dadurch ist TYPE A B; mit einem erst später
         * definierten B weiterhin ungültig. REF darf dagegen über den TYPE-Index auf das vorindexierte Symbol
         * zugreifen. Damit funktioniert insbesondere TYPE Node STRUCT[ Next REF Node ];.
         */
        return introduceSymbol(environment, symbol);
    }
}

/** Shared by DCL, SPC and formal parameter analysis. Follow value-contained
 * components, but never cross a REF boundary. */
export function containedSynchronizationType(
    type: SemanticType,
    state: SemanticAnalysisState,
    visited: Set<SemanticType> = new Set()
): 'SEMA' | 'BOLT' | undefined {
    const actual = state.resolveUnderlyingType(type);
    if (!actual || visited.has(actual)) return undefined;
    visited.add(actual);
    switch (actual.kind) {
        case SemanticTypeKind.Sema: return 'SEMA';
        case SemanticTypeKind.Bolt: return 'BOLT';
        case SemanticTypeKind.Array:
        case SemanticTypeKind.VirtualArray:
            return containedSynchronizationType(actual.elementType, state, visited);
        case SemanticTypeKind.Struct:
            for (const component of actual.components) {
                const found = containedSynchronizationType(component.type, state, visited);
                if (found) return found;
            }
            return undefined;
        default:
            return undefined;
    }
}

export function dationDirectionFromValue(value: string): DationDirection | undefined {
    return value === 'IN' || value === 'OUT' || value === 'INOUT' ? value : undefined;
}

export function dationClassFromValue(value: string): DationClass | undefined {
    return value === 'ALPHIC' || value === 'BASIC' || value === 'ALL' ? value : undefined;
}

export function globalSymbolAttribute(
    attribute: GlobalAttributeNode | undefined
): GlobalSymbolAttribute | undefined {
    if (!attribute) {
        return undefined;
    }

    return { kind: 'global' };
}

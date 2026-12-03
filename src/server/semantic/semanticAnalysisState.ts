// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstKind } from '../ast/astKind';
import type { DefineDeclarationNode } from '../ast/preproc/defineDeclarationNode';
import type { AstNode } from '../ast/astNode';
import type { CompilerConstantExpressionNode } from '../ast/preproc/compilerConstantExpressionNode';
import { CompilerConstantExpressionEvaluator, type EvaluatedCompilerConstant } from './compilerConstantExpressionEvaluator';
import { SourceValue } from '../core/sourceValue';
import type { Location } from '../core/location';
import type { ModuleNode } from '../ast/module/moduleNode';
import type { ShellCommandNode } from '../ast/module/shellCommandNode';
import { TypeDeclarationNode } from '../ast/problem/declarations/typeDeclarationNode';
import type { DclDeclarationSentenceNode } from '../ast/problem/declarations/dclDeclarationSentenceNode';
import { TaskDeclarationNode } from '../ast/problem/declarations/taskDeclarationNode';
import { ProcedureDeclarationNode } from '../ast/problem/declarations/procedureDeclarationNode';
import { LiteralExpressionNode } from '../ast/problem/expressions/literalExpressionNode';
import { NameExpressionNode } from '../ast/problem/expressions/nameExpressionNode';
import { ParenthesizedExpressionNode } from '../ast/problem/expressions/parenthesizedExpressionNode';
import type { ExpressionNode } from '../ast/problem/expressions/expressionNode';
import { ExpressionTypeResolver, ExpressionTypeResolverContext } from './expressionTypeResolver';
import type { CharacterTransferDiagnosticContext } from './procedureActualParameterValidator';
import type { ProcedureParameterNameIndex } from './procedureParameterNameIndex';
import type { FormatListNode } from '../ast/problem/statements/formatListNode';
import type { FormatReferenceNode } from '../ast/problem/statements/formatReferenceNode';
import { RepetitionNode } from '../ast/problem/statements/repetitionNode';
import type { ClockConstantNode } from '../ast/problem/expressions/clockConstantNode';
import { ConstantFixedExpressionNode } from '../ast/problem/expressions/constantFixedExpressionNode';
import type { DurationConstantNode } from '../ast/problem/expressions/durationConstantNode';
import type { SignedConstantExpressionNode } from '../ast/problem/expressions/signedConstantExpressionNode';
import { DimensionAttributeNode } from '../ast/problem/dimensions/dimensionAttributeNode';
import type { VirtualDimensionListNode } from '../ast/problem/dimensions/virtualDimensionListNode';
import { DimensionBoundariesNode } from '../ast/problem/dimensions/dimensionBoundariesNode';
import { createEnvironment, introduceSymbol, type Environment } from './environment';
import { compilerFamilyConstant, type CompilerFamily } from './compilerConstants';
import { SemanticCallCollector } from './semanticCallCollector';
import type { SemanticCallForm, SemanticCallTarget, CallValidation } from './semanticCallModel';
import { SemanticContext } from './semanticContext';
import { DEFAULT_TIME_RESOLUTION } from './moduleConfiguration';
import type { ModuleConfiguration, TimeResolution } from './moduleConfiguration';
import { SemanticConstantKind } from './semanticConstantValue';
import type {
    ClockConstantValue,
    DurationConstantValue,
    FixedConstantValue,
    SemanticConstantValue,
    SemanticInitialValue,
    TimeConstantValue
} from './semanticConstantValue';
import type { SemanticDiagnostic } from './semanticDiagnostic';
import {
    SemanticDiagnosticCode,
    SemanticDiagnosticSeverity
} from './semanticDiagnostic';
import {
    SemanticType,
    ProcedureType,
    SemanticTypeKind
} from './semanticType';
import {
    DataObjectSymbol,
    FormatSymbol,
    LoopControlVariableSymbol,
    ParameterSymbol,
    ProcedureSymbol,
    SemanticSymbol,
    TaskSymbol,
    TypeSymbol
} from './symbol';
import { SymbolKind } from './symbolKind';
import { resolveSymbol, resolveSymbolInConstantContext } from './symbolResolver';
import {
    semanticTypeEquals,
    procedureSignaturesEqual,
    isProcedureSignatureResolved,
    isReferenceTargetCompatible
} from './semanticTypeComparison';
import type { BuiltinDefinition } from './builtins/builtinSignature';
import { createScope, ScopeKind, type Scope } from './scope';
import { DeclarationIndex, IndexedDeclaration } from './declarationIndex';
import type { ResolvedModuleHeaderControls } from './moduleControlResolver';
import type { LocalSpecificationRelation } from './localSpecificationRelation';
import { TypeIndex } from './typeIndex';
import { OperatorDeclarationIndex, type OperatorOverload } from './operatorDeclarationIndex';
import { OperatorBindingIndex } from './operatorBindingIndex';
import { SystemObjectDeclaration, SystemObjectIndex } from './systemObjectIndex';
import {
    SemanticTypeResolver,
    SemanticTypeResolverContext
} from './semanticTypeResolver';
import {
    ConstantFixedExpressionEvaluator,
    ConstantFixedExpressionEvaluatorContext
} from './constantFixedExpressionEvaluator';
import {
    InitializationResolver,
    InitializationResolverContext
} from './initializationResolver';
import {
    TimeConstantEvaluator,
    TimeConstantEvaluatorContext
} from './timeConstantEvaluator';

export interface SemanticAnalysisOptions {
    /** Enabled by default. Warn only when a CHAR value is copied to a shorter target. */
    readonly warnOnCharTruncation?: boolean;
    /** Family of the compiler executable, not the module target P= setting. */
    readonly compilerFamily?: CompilerFamily;
}

export class SemanticAnalysisState implements
    SemanticTypeResolverContext,
    ConstantFixedExpressionEvaluatorContext,
    InitializationResolverContext,
    TimeConstantEvaluatorContext,
    ExpressionTypeResolverContext {
    private parameterNames: ProcedureParameterNameIndex | undefined;

    constructor(options: SemanticAnalysisOptions = {}) {
        this.warnOnCharTruncation = options.warnOnCharTruncation !== false;
        let environment = createEnvironment(this.translationUnitScope, undefined);
        if (options.compilerFamily) {
            const { symbol, value } = compilerFamilyConstant(options.compilerFamily);
            this.declarationIndex.index(this.translationUnitScope, { kind: symbol.kind, name: symbol.name });
            this.translationUnitScope.symbols.push(symbol);
            this.registerNamedConstant(symbol, value);
            environment = introduceSymbol(environment, symbol);
        }
        this.initialTranslationUnitEnvironment = environment;
    }

    /** Presentation metadata can be supplied once the complete AST is available. */
    setProcedureParameterNameIndex(index: ProcedureParameterNameIndex): void {
        this.parameterNames = index;
    }

    readonly warnOnCharTruncation: boolean;
    readonly translationUnitScope = createScope(ScopeKind.TranslationUnit, undefined);
    /** Seed of both passes. Source-ordered DEFINE replay will extend it later. */
    readonly initialTranslationUnitEnvironment: Environment;

    readonly typeDefinitions = new Map<TypeSymbol, SemanticType>();
    readonly expressionTypes = new Map<ExpressionNode, SemanticType>();
    readonly procedureReturnTypeStack: (SemanticType | undefined)[] = [];
    readonly bindings = new Map<SourceValue<string>, SemanticSymbol>();
    readonly builtinBindings = new Map<SourceValue<string>, BuiltinDefinition>();
    readonly monadicOperatorBindings = new Set<SourceValue<string>>();
    readonly diagnostics: SemanticDiagnostic[] = [];

    /** SourceValue may be synthetic (not backed by source text). Such values
     * cannot produce an LSP diagnostic. Keep SemanticDiagnostic.location
     * required and include secondary locations only when they exist. */
    private addDiagnostic(diagnostic: {
        readonly code: SemanticDiagnosticCode;
        readonly severity: SemanticDiagnosticSeverity;
        readonly location: Location | undefined;
        readonly message: string;
        readonly relatedLocations?: readonly {
            readonly location: Location | undefined;
            readonly message: string;
        }[] | undefined;
    }): void {
        if (!diagnostic.location) return;
        const relatedLocations = diagnostic.relatedLocations?.filter(
            (entry): entry is { readonly location: Location; readonly message: string } =>
                entry.location !== undefined
        );
        this.diagnostics.push({
            code: diagnostic.code,
            severity: diagnostic.severity,
            location: diagnostic.location,
            message: diagnostic.message,
            ...(relatedLocations?.length ? { relatedLocations } : {})
        });
    }

    readonly constantFixedExpressionValues = new Map<ConstantFixedExpressionNode, FixedConstantValue>();
    readonly constantFixedValues = new Map<AstNode, FixedConstantValue>();
    readonly namedConstantValues = new Map<DataObjectSymbol, SemanticConstantValue>();
    readonly initialValues = new Map<DataObjectSymbol, SemanticInitialValue>();
    readonly timeConstantValues = new Map<AstNode, TimeConstantValue>();
    readonly semaPresetValues = new Map<DataObjectSymbol, readonly FixedConstantValue[]>();
    readonly earlyModuleHeaders = new Map<ModuleNode, ResolvedModuleHeaderControls>();
    readonly moduleConfigurations = new Map<ModuleNode, ModuleConfiguration>();
    readonly shellCommandsByProcedure = new Map<ProcedureDeclarationNode, ShellCommandNode>();
    readonly moduleConfigurationsByScope = new Map<Scope, ModuleConfiguration>();
    readonly declarationIndex = new DeclarationIndex();
    readonly typeIndex = new TypeIndex();
    readonly operatorDeclarations = new OperatorDeclarationIndex();
    readonly callCollector = new SemanticCallCollector();
    readonly operatorBindings = new Map<SourceValue<string>, OperatorOverload>();
    readonly systemObjectIndex = new SystemObjectIndex();
    readonly scopes = new Map<AstNode, Scope>();
    /** Completed structural indexing operations, keyed by AST identity and enclosing scope. */
    readonly indexedNodes = new Map<AstNode, Scope | undefined>();
    /** Only early declarations need replay data. Values and bindings remain in the usual maps. */
    readonly earlyDeclarations = new Map<TypeDeclarationNode | DclDeclarationSentenceNode | DefineDeclarationNode, {
        readonly scope: Scope;
        readonly introducedSymbols: readonly SemanticSymbol[];
    }>();

    private completionStarted = false;

    assertEarlyAnalysisOpen(): void {
        if (this.completionStarted) throw new Error('Semantic analysis state has already entered completion.');
    }

    beginCompletion(): void {
        this.assertEarlyAnalysisOpen();
        this.completionStarted = true;
    }
    readonly typeSymbols = new Map<TypeDeclarationNode, TypeSymbol>();
    readonly taskSymbols = new Map<TaskDeclarationNode, TaskSymbol>();
    readonly procedureSymbols = new Map<ProcedureDeclarationNode, ProcedureSymbol>();
    readonly formatSymbols = new Map<SourceValue<string>, FormatSymbol>();
    readonly formatListsByName = new Map<SourceValue<string>, FormatListNode | undefined>();
    readonly localSpecificationRelations = new Map<SourceValue<string>, LocalSpecificationRelation>();
    readonly parameterSymbols = new Map<SourceValue<string>, ParameterSymbol>();
    readonly loopControlSymbols = new Map<RepetitionNode, LoopControlVariableSymbol>();
    readonly loopControlScopes = new Map<SourceValue<string>, Scope>();
    readonly rejectedLoopControlVariables = new Set<SourceValue<string>>();
    readonly dataDeclarationScopes = new Map<SourceValue<string>, Scope>();
    readonly rejectedDataDeclarations = new Set<SourceValue<string>>();
    readonly unresolvedReferenceTargets = new Map<Scope, Map<string, TypeSymbol>>();
    readonly forwardReferences = new Map<TypeSymbol, SourceValue<string>[]>();
    readonly typeResolver = new SemanticTypeResolver(this);
    readonly constantFixedExpressionEvaluator = new ConstantFixedExpressionEvaluator(this);
    readonly compilerConstantExpressionEvaluator = new CompilerConstantExpressionEvaluator(this);
    readonly referenceInitializerIdentifiers = new Set<SourceValue<string>>();
    nameAccessProtections: ReadonlyMap<SourceValue<string>, boolean> = new Map();
    readonly initializationResolver = new InitializationResolver(this);
    readonly timeConstantEvaluator = new TimeConstantEvaluator(this);
    readonly expressionTypeResolver = new ExpressionTypeResolver(this);

    /** Resolve R(name) in indexed lexical scopes (including forward declarations). */
    resolveFormatReference(name: SourceValue<string>, env: Environment): void {
        let scope: Scope | undefined = env.scope;
        while (scope) {
            const declaration = this.declarationIndex.lookupInScope(scope, name.value);
            if (declaration) {
                const format = declaration.kind === SymbolKind.Format
                    ? this.formatSymbols.get(declaration.name) : undefined;
                if (format) this.bind(name, format);
                else this.reportFormatReference(name, 'R(...) erwartet eine FORMAT-Deklaration.');
                return;
            }
            scope = scope.parent;
        }
        this.reportFormatReference(name, `Unbekannte FORMAT-Deklaration '${name.value}'.`);
    }

    /** Resolve R(...) in the lexical scope of the actual AST reference.
     * A FORMAT declaration can be used in another task's scope, and can
     * itself contain R(...) references. The call site must not shadow them. */
    lookupFormatList(reference: FormatReferenceNode, env: Environment): FormatListNode | undefined {
        let scope: Scope | undefined = this.indexedEnvironmentFor(reference, env).scope;
        while (scope) {
            const declaration = this.declarationIndex.lookupInScope(scope, reference.identifier.value);
            if (declaration) return declaration.kind === SymbolKind.Format
                ? this.formatListsByName.get(declaration.name) : undefined;
            scope = scope.parent;
        }
        return undefined;
    }

    /** The repeat operand in R(FORMAT) belongs to the declaration's scope,
     * not to the environment of the statement currently using that format. */
    tryEvaluateFormatRepeat(expression: ExpressionNode, env: Environment): bigint | undefined {
        return this.tryEvaluateFixedExpression(expression, this.indexedEnvironmentFor(expression, env));
    }

    private indexedEnvironmentFor(node: AstNode, fallback: Environment): Environment {
        let current: AstNode | undefined = node;
        while (current) {
            const scope = this.scopes.get(current);
            if (scope) return this.indexedEnvironmentFromScope(scope);
            current = current.parent;
        }
        return fallback;
    }

    private indexedEnvironmentFromScope(scope: Scope): Environment {
        return { scope, introducedSymbols: scope.symbols, previous: undefined,
            outer: scope.parent ? this.indexedEnvironmentFromScope(scope.parent) : undefined };
    }

    private reportFormatReference(name: SourceValue<string>, message: string): void {
        if (name.location) this.diagnostics.push({
            code: SemanticDiagnosticCode.InvalidFormatReference,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location, message
        });
    }

    createContext(): SemanticContext {
        return new SemanticContext(
            this.typeDefinitions,
            this.bindings,
            this.diagnostics,
            this.constantFixedExpressionValues,
            this.namedConstantValues,
            this.initialValues,
            this.constantFixedValues,
            this.timeConstantValues,
            this.semaPresetValues,
            this.moduleConfigurations,
            this.shellCommandsByProcedure,
            this.builtinBindings,
            this.localSpecificationRelations,
            this.expressionTypes,
            undefined,
            this.monadicOperatorBindings,
            this.referenceInitializerIdentifiers,
            this.nameAccessProtections,
            new OperatorBindingIndex(
                new Map([...this.operatorDeclarations.values()].map(overload => [overload.name, overload])),
                new Map([...this.operatorBindings].map(([site, overload]) => [site, overload.name]))
            ),
            this.callCollector.finish(this.localSpecificationRelations)
        );
    }

    tryEvaluateFixedExpression(expression: ExpressionNode, environment: Environment): bigint | undefined {
        return this.constantFixedExpressionEvaluator.tryEvaluateExpression(expression, environment);
    }

    tryResolveConstantFixedIdentifier(
        identifier: SourceValue<string>, environment: Environment
    ): bigint | undefined {
        const symbol = resolveSymbol(environment, identifier.value);
        if (!symbol || symbol.kind !== SymbolKind.DataObject) return undefined;
        const value = this.namedConstantValues.get(symbol);
        return value?.kind === SemanticConstantKind.Fixed ? value.value : undefined;
    }

    recordExpressionType(expression: ExpressionNode, type: SemanticType): void {
        this.expressionTypes.set(expression, type);
    }

    recordCall(node: AstNode, site: SourceValue<string>, form: SemanticCallForm,
        target: SemanticCallTarget, validation: CallValidation): void {
        this.callCollector.record(node, site, form, target, validation);
    }

    recordProcedureAddress(expression: ExpressionNode): void {
        let node: ExpressionNode | undefined = expression;
        while (node instanceof ParenthesizedExpressionNode) node = node.expression;
        if (node instanceof NameExpressionNode && node.segments.length === 1 && !node.segments[0]!.suffix) {
            this.callCollector.procedureAddress(node.segments[0]!.identifier);
        }
    }

    boundCallTarget(site: SourceValue<string>): SemanticCallTarget {
        const symbol = this.bindings.get(site);
        return symbol?.kind === SymbolKind.Procedure
            ? { kind: 'static', declaration: symbol.name }
            : { kind: 'indirect', ...(symbol ? { reference: symbol.name } : {}) };
    }

    bindOperator(source: SourceValue<string>, overload: OperatorOverload): void {
        this.operatorBindings.set(source, overload);
    }

    isBoundOperator(source: SourceValue<string>): boolean {
        return this.operatorBindings.has(source);
    }

    reportUnsupportedOperatorDeclaration(source: SourceValue<string>, named: boolean): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.UnsupportedOperatorDeclaration,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: named
                ? `Frei benannte Operatoren ('${source.value}') werden von RTOS-UH nicht unterstützt.`
                : 'Die Deklaration eines monadischen Minusoperators wird von RTOS-UH nicht unterstützt.'
        });
    }

    reportAmbiguousOperator(source: SourceValue<string>, candidates: readonly OperatorOverload[]): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.AmbiguousOperator,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Mehrdeutige Überladung für Operator '${source.value}'.`,
            relatedLocations: candidates.map(candidate => ({ location: candidate.name.location,
                message: 'Passende Operatordeklaration.' }))
        });
    }

    reportInvalidExpressionOperands(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidExpressionOperands,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Unzulässige Operandentypen für Operator '${source.value}'.`
        });
    }

    reportUnsupportedContExpression(source: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.UnsupportedContExpression,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'CONT ist in RTOS-UH nur links in einer Zuweisung zulässig.'
        });
    }

    reportUnsupportedBitConcatenation(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.UnsupportedBitConcatenation,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `BIT-Verkettung mit '${source.value}' ist in RTOS-UH nicht implementiert.`
        });
    }

    reportInvalidFunctionArgumentType(
        source: SourceValue<string>, functionName: SourceValue<string>, position: number,
        expected: SemanticType, actual: SemanticType
    ): void {
        if (!source.location) return;
        const symbol = this.bindings.get(functionName);
        const formalName = symbol
            ? this.parameterNames?.nameForSymbol(symbol, position - 1, this)?.name.value
            : undefined;
        const label = `Aktualparameter ${position}`
            + (formalName ? ` ('${formalName}')` : '');
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidCallArgumentType,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `${label} von '${functionName.value}': `
                + `erwartet ${this.diagnosticTypeName(expected)}, `
                + `erhalten ${this.diagnosticTypeName(actual)}.`
        });
    }

    reportNilIdentificationArgument(
        source: SourceValue<string>, target: SourceValue<string>, position: number
    ): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.NilIdentificationArgument,
            severity: SemanticDiagnosticSeverity.Warning,
            location: source.location,
            message: `Aktualparameter ${position} von '${target.value}': `
                + 'NIL wird an einen IDENT-Formalparameter übergeben; '
                + 'ein Zugriff im Prozedurrumpf kann zur Dereferenzierung der Adresse 0 führen.'
        });
    }

    reportReferenceVariableProtectionLoss(
        source: SourceValue<string>, target: SourceValue<string>, position: number
    ): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ReferenceVariableProtectionLoss,
            severity: SemanticDiagnosticSeverity.Warning,
            location: source.location,
            message: `Aktualparameter ${position} von '${target.value}': `
                + 'Eine INV-geschützte Referenzvariable wird an REF STRUCT[] IDENT übergeben; '
                + 'der Schutz der Referenzvariablen ist damit nicht gewährleistet.'
        });
    }

    reportReferenceTargetProtectionLoss(
        source: SourceValue<string>, target: SourceValue<string>, position: number
    ): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ReferenceTargetProtectionLoss,
            severity: SemanticDiagnosticSeverity.Warning,
            location: source.location,
            message: `Aktualparameter ${position} von '${target.value}': `
                + 'REF INV wird an REF STRUCT[] IDENT übergeben; '
                + 'der Schutz des referenzierten Objekts ist damit nicht gewährleistet.'
        });
    }

    reportReferenceComponentProtectionLoss(source: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ReferenceComponentProtectionLoss,
            severity: SemanticDiagnosticSeverity.Warning,
            location: source.location,
            message: 'Die Adresse einer INV-geschützten Strukturkomponente wird als veränderbare REF übertragen; der INV-Schutz ist damit nicht gewährleistet.'
        });
    }

    reportProtectedReferenceVariableTransfer(source: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ProtectedReferenceVariableTransfer,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'Eine INV-geschützte Referenzvariable darf in RTOS-UH nicht als veränderbare REF übertragen werden.'
        });
    }

    reportMutableReferenceToCharacterLiteral(
        source: SourceValue<string>, target: SourceValue<string>, position: number
    ): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.MutableReferenceToCharacterLiteral,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Aktualparameter ${position} von '${target.value}': `
                + 'Ein CHARACTER-Literal darf in RTOS-UH nicht als veränderbare REF STRUCT[] übergeben werden.'
        });
    }

    reportInvalidIdentificationArgument(
        source: SourceValue<string>, target: SourceValue<string>,
        position: number, formalName?: string, reason?: 'protected'
    ): void {
        if (!source.location) return;
        const symbol = this.bindings.get(target);
        const name = formalName ?? (symbol
            ? this.parameterNames?.nameForSymbol(symbol, position - 1, this)?.name.value
            : undefined);
        const label = `Aktualparameter ${position}` + (name ? ` ('${name}')` : '');
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidIdentificationArgument,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: reason === 'protected'
                ? `${label} von '${target.value}' ist INV-geschützt und darf nicht an einen veränderbaren IDENT-Formalparameter übergeben werden.`
                : `${label} von '${target.value}' muss ein identifizierbares Objekt (IDENT) sein.`
        });
    }

    reportCharacterTruncation(
        source: SourceValue<string>, targetLength: number, sourceLength: number,
        context: CharacterTransferDiagnosticContext
    ): void {
        if (!this.warnOnCharTruncation) return;
        let label: string;
        switch (context.kind) {
            case 'assignment': label = 'Zuweisung'; break;
            case 'return': label = 'RETURN'; break;
            case 'argument': {
                const symbol = this.bindings.get(context.target);
                const formalName = symbol
                    ? this.parameterNames?.nameForSymbol(symbol, context.position - 1, this)?.name.value
                    : undefined;
                label = `Aktualparameter ${context.position}`
                    + (formalName ? ` ('${formalName}')` : '')
                    + ` von '${context.target.value}'`;
                break;
            }
        }
        this.addDiagnostic({
            code: SemanticDiagnosticCode.PossibleCharacterTruncation,
            severity: SemanticDiagnosticSeverity.Warning,
            location: source.location,
            message: `${label}: CHAR(${sourceLength}) wird auf CHAR(${targetLength}) `
                + 'gek\u00fcrzt (m\u00f6glicher Zeichenverlust).'
        });
    }

    private diagnosticTypeName(type: SemanticType): string {
        switch (type.kind) {
            case SemanticTypeKind.Fixed:
            case SemanticTypeKind.Float:
                return `${SemanticTypeKind[type.kind].toUpperCase()}`
                    + (type.precision === undefined ? '' : `(${type.precision})`);
            case SemanticTypeKind.Bit:
            case SemanticTypeKind.Character:
                return `${type.kind === SemanticTypeKind.Bit ? 'BIT' : 'CHAR'}`
                    + (type.length === undefined ? '' : `(${type.length})`);
            case SemanticTypeKind.Reference:
                return `REF ${type.targetInvariant ? 'INV ' : ''}`
                    + this.diagnosticTypeName(type.target);
            case SemanticTypeKind.VoidReference:
                return `REF ${type.targetInvariant ? 'INV ' : ''}STRUCT[]`;
            case SemanticTypeKind.Struct:
                // An anonymous STRUCT has no TYPE name. Show its components
                // instead of displaying two indistinguishable STRUCT[...] labels.
                return `STRUCT[${type.components.map(component =>
                    `${component.name.value} ${this.diagnosticTypeName(component.type)}`
                ).join(', ')}]`;
            case SemanticTypeKind.Array:
                return `ARRAY(${type.dimensions.map(dimension =>
                    `${dimension.lowerBound}:${dimension.upperBound}`).join(', ')}) OF `
                    + this.diagnosticTypeName(type.elementType);
            case SemanticTypeKind.VirtualArray:
                return `VIRTUAL ARRAY(rank ${type.rank}) OF `
                    + this.diagnosticTypeName(type.elementType);
            case SemanticTypeKind.Dation:
                return `DATION${type.direction ? ` ${type.direction}` : ''} ${type.dationClass}`;
            case SemanticTypeKind.Named: {
                // Keep the declared name of composite types (notably STRUCT).
                // For aliases of scalar types retain the previous diagnostic
                // spelling, e.g. TYPE MyInt FIXED is reported as FIXED.
                const resolved = this.resolveUnderlyingType(type);
                if (!resolved || resolved.kind === SemanticTypeKind.Struct
                    || resolved.kind === SemanticTypeKind.Array
                    || resolved.kind === SemanticTypeKind.VirtualArray
                    || resolved.kind === SemanticTypeKind.Reference
                    || resolved.kind === SemanticTypeKind.VoidReference) {
                    return type.symbol.name.value;
                }
                return this.diagnosticTypeName(resolved);
            }
            default:
                return SemanticTypeKind[type.kind].toUpperCase();
        }
    }

    reportInvalidAssignmentTarget(source: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidAssignmentTarget,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Zuweisungsziel '${source.value}' bezeichnet kein beschreibbares Objekt.`
        });
    }

    reportAssignmentToInvariant(source: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.AssignmentToInvariant,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Zuweisungsziel '${source.value}' ist INV-geschützt.`
        });
    }

    reportInvalidAssignmentValueType(
        source: SourceValue<string>, target: SemanticType, actual: SemanticType
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidAssignmentValueType,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Zuweisung: erwartet ${this.diagnosticTypeName(target)}, `
                + `erhalten ${this.diagnosticTypeName(actual)}.`
        });
    }

    reportInvalidNilAssignment(source: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidAssignmentValueType,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'NIL darf nur einem REF-Zuweisungsziel zugewiesen werden.'
        });
    }

    reportInvalidContAssignmentTarget(source: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidContAssignmentTarget,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'CONT erwartet links ein Zuweisungsziel vom Typ REF.'
        });
    }

    reportInvalidArrayAssignment(source: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidArrayAssignment,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'Die Zuweisung eines gesamten Feldes ist in RTOS-UH nicht zulässig.'
        });
    }

    reportInvalidArrayIndexCount(source: SourceValue<string>, expected: number, actual: number): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidArrayIndexCount,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Feld '${source.value}' erwartet ${expected} Indizes, erhalten: ${actual}.`
        });
    }

    reportConstantIndexOutOfBounds(
        source: SourceValue<string>, owner: SourceValue<string>, dimension: number | undefined,
        index: bigint, lower: bigint, upper: bigint | undefined
    ): void {
        if (!source.location) return;
        const description = dimension === undefined
            ? `Selektor '.${owner.value}'` : `Feld '${owner.value}', Dimension ${dimension}`;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ConstantIndexOutOfBounds,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Konstanter Index ${index} für ${description} liegt außerhalb der Grenzen `
                + `${lower}:${upper === undefined ? '?' : upper}.`
        });
    }

    reportInvalidStringSelectorIndexType(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidStringSelectorIndexType,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Index für '.${source.value}' muss vom Typ FIXED sein.`
        });
    }

    reportInvalidStringSelectorIndexCount(source: SourceValue<string>, actual: number): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidStringSelectorIndexCount,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Selektor '.${source.value}' erwartet genau einen Index, erhalten: ${actual}.`
        });
    }

    reportInvalidArrayBoundDimension(
        source: SourceValue<string>, operator: SourceValue<string>, dimension: bigint, rank: number
    ): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidArrayBoundDimension,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Dimension ${dimension} bei '${operator.value}' liegt außerhalb des Feldrangs 1:${rank}.`
        });
    }

    reportInvalidArrayIndexType(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidArrayIndexType,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Feldindizes für '${source.value}' müssen vom Typ FIXED sein.`
        });
    }

    reportInvalidNameSuffix(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidNameSuffix,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `'${source.value}' bezeichnet weder ein Feld noch eine aufrufbare Prozedur.`
        });
    }

    reportInvalidStructureSelection(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidStructureSelection,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Strukturselektion '.${source.value}' erfordert einen STRUCT-Typ.`
        });
    }

    reportUnknownStructureComponent(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.UnknownStructureComponent,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Strukturkomponente '${source.value}' ist nicht deklariert.`
        });
    }

    reportInvalidFunctionExpression(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidFunctionExpression,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Prozedur '${source.value}' liefert keinen Wert für einen Ausdruck.`
        });
    }

    reportCaseProblem(
        code: SemanticDiagnosticCode, source: SourceValue<string>, message: string
    ): void {
        if (!source.location) return;
        this.addDiagnostic({ code, severity: SemanticDiagnosticSeverity.Error,
            location: source.location, message });
    }

    reportOverlappingCaseAlternative(
        source: SourceValue<string>, previous: SourceValue<string>, message: string,
        sameAlternative: boolean
    ): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: sameAlternative ? SemanticDiagnosticCode.RedundantCaseSelection
                : SemanticDiagnosticCode.OverlappingCaseAlternative,
            // RTOS-UH M23-M28 accepts overlaps even between alternatives.
            severity: SemanticDiagnosticSeverity.Warning,
            location: source.location,
            message,
            relatedLocations: previous.location ? [{
                location: previous.location,
                message: 'Dieser Auswahlwert ist bereits hier abgedeckt.'
            }] : undefined
        });
    }

    /** Only named invariant objects, not mutable variables with INIT, are constants. */
    tryEvaluateCaseCharacter(expression: ExpressionNode, environment: Environment): string | undefined {
        if (expression.kind === AstKind.ParenthesizedExpression) {
            const inner = (expression as ParenthesizedExpressionNode).expression;
            return inner ? this.tryEvaluateCaseCharacter(inner, environment) : undefined;
        }
        if (expression.kind === AstKind.LiteralExpression) {
            const spelling = (expression as LiteralExpressionNode).literal.value;
            return /^'(?:[^']|'')*'$/.test(spelling)
                ? spelling.slice(1, -1).replace(/''/g, "'") : undefined;
        }
        if (expression.kind === AstKind.NameExpression) {
            const name = expression as NameExpressionNode;
            if (name.segments.length !== 1 || name.segments[0].suffix) return undefined;
            const symbol = resolveSymbol(environment, name.segments[0].identifier.value);
            if (symbol?.kind !== SymbolKind.DataObject) return undefined;
            const value = this.namedConstantValues.get(symbol);
            return value?.kind === SemanticConstantKind.Character ? value.value : undefined;
        }
        return undefined;
    }

    reportInvalidIfCondition(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidIfCondition,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'Die IF-Bedingung muss den Typ BIT(1) besitzen.'
        });
    }

    reportInvalidWhileCondition(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidWhileCondition,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'Die WHILE-Bedingung muss den Typ BIT(1) besitzen.'
        });
    }

    reportInvalidRepetitionFixedExpression(source: SourceValue<string>, clause: 'FROM' | 'BY' | 'TO'): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidRepetitionFixedExpression,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Die ${clause}-Angabe muss vom Typ FIXED sein.`
        });
    }

    reportInvalidBuiltinArgumentType(source: SourceValue<string>, builtinName: string): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidBuiltinArgumentType,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Die Aktualparameter von '${builtinName}' entsprechen keiner zulässigen Einbaufunktionssignatur.`
        });
    }

    reportInvariantReferenceResult(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvariantReferenceResult,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'REF INV ist als Ergebnistyp einer Prozedur oder eines Operators in RTOS-UH nicht zulässig.'
        });
    }

    reportInvalidReturnType(source: SourceValue<string>): void {
        if (!source.location) return;
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidReturnType,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: 'Der Ausdruckstyp ist mit dem Rückgabetyp der Prozedur nicht kompatibel.'
        });
    }

    bind(source: SourceValue<string>, symbol: SemanticSymbol): void {
        this.bindings.set(source, symbol);
    }

    bindBuiltin(source: SourceValue<string>, builtin: BuiltinDefinition): void {
        this.builtinBindings.set(source, builtin);
    }

    bindMonadicOperator(source: SourceValue<string>): void {
        this.monadicOperatorBindings.add(source);
    }

    linkLocalSpecification(
        kind: 'PROC' | 'TASK',
        specification: SourceValue<string>,
        definition: SourceValue<string>
    ): void {
        const relation: LocalSpecificationRelation = { kind, specification, definition };
        this.localSpecificationRelations.set(specification, relation);
        this.localSpecificationRelations.set(definition, relation);
    }

    evaluateConstantFixedExpression(
        expression: ConstantFixedExpressionNode,
        environment: Environment
    ): bigint | undefined {
        return this.constantFixedExpressionEvaluator.evaluate(expression, environment);
    }

    evaluateCompilerConstantExpression(
        expression: CompilerConstantExpressionNode,
        environment: Environment,
        source: SourceValue<string>
    ): EvaluatedCompilerConstant | undefined {
        const checkpoint = this.diagnostics.length;
        const result = this.compilerConstantExpressionEvaluator.evaluate(expression, environment, source);
        if (!result && this.diagnostics.length === checkpoint) {
            this.reportConstantExpressionNotEvaluable(source, source.value);
        }
        return result;
    }

    evaluateClockConstant(
        constant: ClockConstantNode,
        environment: Environment
    ): ClockConstantValue | undefined {
        return this.timeConstantEvaluator.evaluateClock(constant, environment);
    }

    evaluateDurationConstant(
        constant: DurationConstantNode,
        environment: Environment
    ): DurationConstantValue | undefined {
        return this.timeConstantEvaluator.evaluateDuration(constant, environment);
    }

    evaluateSignedDurationConstantExpression(
        expression: SignedConstantExpressionNode,
        environment: Environment
    ): DurationConstantValue | undefined {
        return this.timeConstantEvaluator.evaluateSignedDurationConstantExpression(
            expression,
            environment
        );
    }

    recordConstantFixedValue(
        node: AstNode,
        value: bigint
    ): void {
        const constantValue: FixedConstantValue = {
            kind: SemanticConstantKind.Fixed,
            value
        };

        this.constantFixedValues.set(node, constantValue);

        if (node.kind === AstKind.ConstantFixedExpression) {
            this.constantFixedExpressionValues.set(
                node as ConstantFixedExpressionNode,
                constantValue
            );
        }
    }

    resolveConstantFixedIdentifier(
        identifier: SourceValue<string>,
        environment: Environment
    ): bigint | undefined {
        const symbol = resolveSymbolInConstantContext(
            environment, identifier.value, this.namedConstantValues
        );

        if (!symbol) {
            this.reportUnknownIdentifier(identifier);
            return undefined;
        }

        this.bind(identifier, symbol);

        if (symbol.kind !== SymbolKind.DataObject) {
            this.reportExpectedNamedFixedConstant(identifier);
            return undefined;
        }

        const value = this.namedConstantValues.get(symbol as DataObjectSymbol);

        if (!value || value.kind !== SemanticConstantKind.Fixed) {
            this.reportExpectedNamedFixedConstant(identifier);
            return undefined;
        }

        return value.value;
    }

    resolveDimensionedType(
        elementType: SemanticType,
        dimension: DimensionAttributeNode,
        environment: Environment
    ): SemanticType | undefined {
        const dimensions: {
            lowerBound: bigint;
            upperBound: bigint;
        }[] = [];

        for (const child of dimension.getChildren()) {
            if (child.kind !== AstKind.DimensionBoundaries) {
                throw new Error(`Unexpected AST kind in dimension attribute: ${child.kind}`);
            }

            const boundaries = child as DimensionBoundariesNode;
            const lower = boundaries.lowerBoundary
                ? this.evaluateConstantFixedExpression(boundaries.lowerBoundary, environment)
                : BigInt(1);
            const upper = this.evaluateConstantFixedExpression(boundaries.upperBoundary, environment);

            if (lower === undefined || upper === undefined) {
                return undefined;
            }

            if (upper < lower) {
                return undefined;
            }

            dimensions.push({
                lowerBound: lower,
                upperBound: upper
            });
        }

        return {
            kind: SemanticTypeKind.Array,
            elementType,
            dimensions
        };
    }

    resolveVirtualDimensionedType(
        elementType: SemanticType,
        dimensions: VirtualDimensionListNode
    ): SemanticType {
        return {
            kind: SemanticTypeKind.VirtualArray,
            elementType,
            rank: dimensions.rank
        };
    }

    registerNamedConstant(symbol: DataObjectSymbol, value: SemanticConstantValue): void {
        this.namedConstantValues.set(symbol, value);
    }

    registerInitialValues(symbol: DataObjectSymbol, value: SemanticInitialValue): void {
        this.initialValues.set(symbol, value);
    }

    timeResolution(environment: Environment): TimeResolution {
        let scope: Scope | undefined = environment.scope;

        while (scope) {
            const configuration = this.moduleConfigurationsByScope.get(scope);

            if (configuration) {
                return configuration.timeResolution;
            }

            scope = scope.parent;
        }

        return DEFAULT_TIME_RESOLUTION;
    }

    recordTimeConstantValue(
        node: AstNode,
        value: TimeConstantValue
    ): void {
        this.timeConstantValues.set(node, value);
    }

    resolveUnderlyingType(type: SemanticType, visited: Set<TypeSymbol> = new Set()): SemanticType | undefined {
        if (type.kind !== SemanticTypeKind.Named) {
            return type;
        }

        if (visited.has(type.symbol)) {
            return undefined;
        }

        visited.add(type.symbol);

        const definition = this.typeDefinitions.get(type.symbol);
        return definition === undefined
            ? undefined
            : this.resolveUnderlyingType(definition, visited);
    }

    resolveNamedConstantIdentifier(
        identifier: SourceValue<string>,
        environment: Environment,
        expectedKind: SemanticConstantKind,
        expectedTypeName: string
    ): SemanticConstantValue | undefined {
        const symbol = resolveSymbolInConstantContext(
            environment, identifier.value, this.namedConstantValues
        );

        if (!symbol) {
            this.reportUnknownIdentifier(identifier);
            return undefined;
        }

        this.bind(identifier, symbol);

        if (symbol.kind !== SymbolKind.DataObject) {
            this.reportExpectedNamedConstant(identifier, expectedTypeName);
            return undefined;
        }

        const value = this.namedConstantValues.get(symbol as DataObjectSymbol);

        if (!value || value.kind !== expectedKind) {
            this.reportExpectedNamedConstant(identifier, expectedTypeName);
            return undefined;
        }

        return value;
    }

    resolveReferenceInitializer(
        identifier: SourceValue<string>,
        expectedTargetType: SemanticType | undefined,
        targetInvariant: boolean,
        environment: Environment
    ): DataObjectSymbol | TaskSymbol | ProcedureSymbol | undefined {
        const symbol = resolveSymbol(environment, identifier.value);

        if (!symbol) {
            this.reportUnknownIdentifier(identifier);
            return undefined;
        }

        this.bind(identifier, symbol);

        // A TASK is a referenceable object, but not a data object.
        if (symbol.kind === SymbolKind.Task) {
            if (expectedTargetType?.kind !== SemanticTypeKind.Task) {
                this.reportInvalidInitialization(identifier, 'REF');
                return undefined;
            }

            this.referenceInitializerIdentifiers.add(identifier);
            return symbol;
        }

        if (symbol.kind === SymbolKind.Procedure) {
            if (expectedTargetType?.kind !== SemanticTypeKind.Procedure
                || !symbol.signature || !semanticTypeEquals(expectedTargetType, symbol.signature)) {
                this.reportInvalidInitialization(identifier, 'REF PROC');
                return undefined;
            }
            this.referenceInitializerIdentifiers.add(identifier);
            return symbol;
        }

        if (symbol.kind !== SymbolKind.DataObject) {
            this.reportInvalidInitialization(identifier, 'REF');
            return undefined;
        }

        // INIT names designate addressable objects, not REF values. Use the
        // same directional target compatibility as REF assignment: a virtual
        // field target matches arrays by rank and element type, not bounds.
        if (expectedTargetType && !isReferenceTargetCompatible(expectedTargetType, symbol.type)) {
            this.reportInvalidInitialization(identifier, 'REF');
            return undefined;
        }

        // An INV object must not be writable through an ordinary REF.
        // REF INV may also refer to an ordinary (writable) object.
        if (symbol.assignmentProtected && !targetInvariant) {
            this.reportInvalidInitialization(identifier, 'REF');
            return undefined;
        }

        this.referenceInitializerIdentifiers.add(identifier);
        return symbol;
    }

    lookupForwardType(name: string, environment: Environment): TypeSymbol | undefined {
        /*
         * resolveSymbol() has already searched all symbols which are currently visible, including outer
         * environments. A forward lookup must therefore only inspect the complete declaration set of the
         * current scope. Searching parent scopes here would make declarations visible before their source
         * position.
         */
        return this.typeIndex.lookupInScope(environment.scope, name);
    }

    getOrCreateUnresolvedReferenceTarget(name: SourceValue<string>, environment: Environment): TypeSymbol {
        let targets = this.unresolvedReferenceTargets.get(environment.scope);

        if (!targets) {
            targets = new Map<string, TypeSymbol>();
            this.unresolvedReferenceTargets.set(environment.scope, targets);
        }

        const existing = targets.get(name.value);

        if (existing) {
            return existing;
        }

        const symbol: TypeSymbol = {
            kind: SymbolKind.Type,
            name
        };

        targets.set(name.value, symbol);

        return symbol;
    }

    markForwardReference(symbol: TypeSymbol, source: SourceValue<string>): void {
        let references = this.forwardReferences.get(symbol);

        if (!references) {
            references = [];
            this.forwardReferences.set(symbol, references);
        }

        references.push(source);
    }

    replaceSymbolBindings(previous: SemanticSymbol, replacement: SemanticSymbol): void {
        for (const [source, symbol] of this.bindings) {
            if (symbol === previous) {
                this.bindings.set(source, replacement);
            }
        }
    }

    reportUnknownType(name: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.UnknownType,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Unbekannter Typ '${name.value}'.`
        });
    }

    reportExpectedType(name: SourceValue<string>, symbol: SemanticSymbol): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ExpectedType,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `'${name.value}' bezeichnet keinen Typ.`
        });

        void symbol;
    }

    reportDuplicateType(name: SourceValue<string>, existing: IndexedDeclaration): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.DuplicateType,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Der Typ '${name.value}' ist in diesem Gültigkeitsbereich bereits definiert.`,
            relatedLocations: [{
                location: existing.name.location,
                message: 'Die erste Definition befindet sich hier.'
            }]
        });
    }

    reportSecondModuleInTranslationUnit(keyword: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.MultipleModulesInTranslationUnit,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: 'RTOS-UH erlaubt nur ein MODULE pro Übersetzungseinheit.'
        });
    }

    reportDeclarationAfterProcedureOrTask(keyword: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.DeclarationAfterProcedureOrTask,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: 'Eine DCL-Deklaration auf Modulebene muss vor der ersten PROC- oder TASK-Definition stehen.'
        });
    }

    reportDuplicateDeclaration(name: SourceValue<string>, existing: IndexedDeclaration): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.DuplicateDeclaration,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Der Bezeichner '${name.value}' ist in diesem Gültigkeitsbereich bereits vereinbart.`,
            relatedLocations: [{
                location: existing.name.location,
                message: 'Die erste Deklaration befindet sich hier.'
            }]
        });
    }

    reportMissingLocalDefinition(name: SourceValue<string>, kind: 'PROC' | 'TASK'): void {
        this.addDiagnostic({
            code: kind === 'PROC'
                ? SemanticDiagnosticCode.MissingLocalProcedureDefinition
                : SemanticDiagnosticCode.MissingLocalTaskDefinition,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Die lokale SPC-Spezifikation '${name.value}' erwartet eine ${kind}-Definition `
                + 'im selben Modul (MISSING PROC/TASK).'
        });
    }

    reportLocalProcedureSpecificationMismatch(
        definition: SourceValue<string>,
        specification: SourceValue<string>
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.LocalProcedureSpecificationMismatch,
            severity: SemanticDiagnosticSeverity.Error,
            location: definition.location,
            message: `Die Signatur von PROC '${definition.value}' stimmt nicht mit der `
                + 'vorherigen SPC-Spezifikation überein.',
            relatedLocations: [{
                location: specification.location,
                message: 'Die vorherige SPC-Spezifikation befindet sich hier.'
            }]
        });
    }

    procedureSignaturesConflict(specification: ProcedureType, definition: ProcedureType): boolean {
        if (!isProcedureSignatureResolved(specification)
            || !isProcedureSignatureResolved(definition)) {
            return false;
        }
        return !procedureSignaturesEqual(specification, definition);
    }

    reportInvalidCallTarget(name: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidCallTarget,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `'${name.value}' ist keine aufrufbare Prozedur.`
        });
    }

    reportInvalidBuiltinCallArity(name: SourceValue<string>, expected: string, actual: number): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidCallArity,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Einbaufunktion '${name.value}' erwartet ${expected} Aktualparameter, erhalten: ${actual}.`
        });
    }

    reportInvalidCallArity(name: SourceValue<string>, expected: number, actual: number): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidCallArity,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Prozedur '${name.value}' erwartet ${expected} Aktualparameter, erhalten: ${actual}.`
        });
    }

    reportDataSpecificationRequiresGlobal(name: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.DataSpecificationRequiresGlobal,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Die SPC-Spezifikation '${name.value}' für ein Datenobjekt benötigt in RTOS-UH GLOBAL.`
        });
    }

    reportMissingDeclarationForSpecification(name: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.MissingDeclarationForSpecification,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Für die lokale SPC-Spezifikation '${name.value}' fehlt eine DCL-Deklaration `
                + 'im selben Modul.'
        });
    }

    reportSystemSpecificationMismatch(
        name: SourceValue<string>,
        systemDeclaration: SystemObjectDeclaration
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.SystemSpecificationMismatch,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Die SPC-Spezifikation '${name.value}' stimmt nicht mit der SYSTEM-Vereinbarung überein.`,
            relatedLocations: [{
                location: systemDeclaration.name.location,
                message: 'Die zugehörige SYSTEM-Vereinbarung befindet sich hier.'
            }]
        });
    }

    reportMissingSystemDeclarationForSpecification(name: SourceValue<string>, typeName: string): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.MissingSystemDeclarationForSpecification,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Für die lokale ${typeName}-Spezifikation '${name.value}' fehlt eine Vereinbarung im SYSTEM-Teil.`
        });
    }

    reportLocalSynchronizationObject(name: SourceValue<string>, typeName: string, parameter: boolean): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.LocalSynchronizationObject,
            severity: SemanticDiagnosticSeverity.Warning,
            location: name.location,
            message: parameter
                ? `Wertparameter '${name.value}' enthält ${typeName}; für taskübergreifende Synchronisation REF oder IDENT verwenden.`
                : `Lokales Objekt '${name.value}' enthält ${typeName} und ist für andere Tasks nicht erreichbar.`
        });
    }

    reportInvalidDeclarationScope(keyword: SourceValue<string>, typeName: string): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidDeclarationScope,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: `${typeName}-Variablen dürfen nur auf Modulebene vereinbart werden.`
        });
    }

    reportGlobalDeclarationOutsideModule(keyword: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.GlobalDeclarationOutsideModule,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: 'Das GLOBAL-Attribut ist nur für Vereinbarungen auf Modulebene zulässig.'
        });
    }

    reportInvalidTaskPriority(
        source: SourceValue<string>,
        value: bigint
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidTaskPriority,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Die Task-Priorität ${value} liegt außerhalb des zulässigen Bereichs 1..32767.`
        });
    }

    reportCompilerConstantOutOfRange(source: SourceValue<string>, value: bigint): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.CompilerConstantOutOfRange,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `Der Wert ${value} liegt außerhalb des darstellbaren Bereichs von FIXED(31).`
        });
    }

    reportConstantExpressionNotEvaluable(keyword: SourceValue<string>, contextName: string): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ConstantExpressionNotEvaluable,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: `${contextName} erwartet einen auswertbaren konstanten FIXED-Ausdruck.`
        });
    }

    reportInvalidDationCreationSource(name: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidDationCreationSource,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `CREATED(${name.value}) erwartet eine spezifizierte System-DATION.`
        });
    }

    reportIncompatibleDationCreation(
        name: SourceValue<string>,
        system: DataObjectSymbol
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.IncompatibleDationCreation,
            severity: SemanticDiagnosticSeverity.Error,
            location: name.location,
            message: `Die Eigenschaften der DATION in CREATED(${name.value}) sind mit der Deklaration nicht verträglich.`,
            relatedLocations: [{
                location: system.name.location,
                message: 'Eigenschaften der spezifizierten System-DATION.'
            }]
        });
    }

    reportDeferredCompilerConstant(identifier: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.CompilerConstantUnavailable,
            severity: SemanticDiagnosticSeverity.Error,
            location: identifier.location,
            message: `Die Konstante '${identifier.value}' ist für die compilerinterne Direktive noch nicht auswertbar.`
        });
    }

    reportUnknownIdentifier(identifier: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.UnknownIdentifier,
            severity: SemanticDiagnosticSeverity.Error,
            location: identifier.location,
            message: `Unbekannter Bezeichner '${identifier.value}'.`
        });
    }

    reportExpectedNamedFixedConstant(identifier: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ExpectedNamedFixedConstant,
            severity: SemanticDiagnosticSeverity.Error,
            location: identifier.location,
            message: `'${identifier.value}' ist keine benannte FIXED-Konstante.`
        });
    }

    reportInvalidInvariantSynchronizationObject(inv: SourceValue<string>, typeName: 'SEMA' | 'BOLT'): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidInvariantSynchronizationObject,
            severity: SemanticDiagnosticSeverity.Error,
            location: inv.location,
            message: `INV ist für ${typeName}-Objekte nicht zulässig: Synchronisationsobjekte müssen veränderlich sein.`
        });
    }

    reportUnsupportedSemaArrayPreset(keyword: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.UnsupportedSemaArrayPreset,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: 'RTOS-UH unterstützt PRESET nicht für SEMA-Felder; PRESET ist nur für einzelne SEMA-Variablen zulässig.'
        });
    }

    reportInvariantWithoutInitialization(identifier: SourceValue<string>): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvariantWithoutInitialization,
            severity: SemanticDiagnosticSeverity.Error,
            location: identifier.location,
            message: `Das INV-Objekt '${identifier.value}' benötigt ein INIT; nach der Deklaration kann ihm `
                + 'kein Wert mehr zugewiesen werden.'
        });
    }

    reportInvalidSemaPresetValue(keyword: SourceValue<string>, value: bigint): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidSemaPresetValue,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: `SEMA-PRESET-Werte dürfen nicht negativ sein (Wert ${value}).`
        });
    }

    reportSemaPresetElementCount(keyword: SourceValue<string>, expected: bigint, actual: number): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.SemaPresetElementCount,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: `PRESET enthält ${actual} Werte, für die deklarierten SEMA-Variablen `
                + `werden ${expected} Werte benötigt.`
        });
    }

    reportExpectedNamedConstant(identifier: SourceValue<string>, expectedTypeName: string): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.ExpectedNamedConstant,
            severity: SemanticDiagnosticSeverity.Error,
            location: identifier.location,
            message: `'${identifier.value}' ist keine benannte ${expectedTypeName}-Konstante.`
        });
    }

    reportInitializationElementCount(
        keyword: SourceValue<string>,
        typeName: string,
        expected: number,
        actual: number
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InitializationElementCount,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: `INIT enthält ${actual} Werte, für die deklarierten ${typeName}-Objekte `
                + `werden ${expected} Werte benötigt.`
        });
    }

    reportTooManyInitializationElements(
        keyword: SourceValue<string>,
        typeName: string,
        available: bigint,
        actual: number
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InitializationElementCount,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message: `INIT enthält ${actual} Werte, für die deklarierten ${typeName}-Felder stehen nur `
                + `${available} Feldelemente zur Verfügung.`
        });
    }

    reportInvalidInitialization(keyword: SourceValue<string>, typeName: string): void {
        const message = typeName === 'FIXED'
            ? 'FIXED-Objekte müssen mit konstanten FIXED-Ausdrücken initialisiert werden.'
            : `${typeName}-Objekte enthalten einen nicht kompatiblen INIT-Wert.`;

        this.addDiagnostic({
            code: typeName === 'FIXED'
                ? SemanticDiagnosticCode.InvalidFixedInitialization
                : SemanticDiagnosticCode.InvalidInitialization,
            severity: SemanticDiagnosticSeverity.Error,
            location: keyword.location,
            message
        });
    }

    reportInitializationValueTooLong(
        source: SourceValue<string>,
        typeName: string,
        maximumLength: number,
        actualLength: number
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InitializationValueTooLong,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `${typeName}-Initialwert hat Länge ${actualLength}; der Zieltyp erlaubt höchstens `
                + `${maximumLength}.`
        });
    }

    reportInvalidClockConstant(
        source: SourceValue<string>,
        message: string
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.InvalidClockConstant,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message
        });
    }

    reportTimeResolutionLoss(
        source: SourceValue<string>,
        typeName: 'CLOCK' | 'DURATION',
        resolution: TimeResolution
    ): void {
        this.addDiagnostic({
            code: SemanticDiagnosticCode.TimeResolutionLoss,
            severity: SemanticDiagnosticSeverity.Error,
            location: source.location,
            message: `${typeName}-Wert ist mit der Modul-Zeitauflösung ${this.formatTimeResolution(resolution)} `
                + 'nicht exakt darstellbar.'
        });
    }

    private formatTimeResolution(resolution: TimeResolution): string {
        if (resolution.numerator === BigInt(1) && resolution.denominator === BigInt(1000)) {
            return '1 ms';
        }

        if (resolution.numerator === BigInt(1) && resolution.denominator === BigInt(20_000)) {
            return '50 us';
        }

        return `${resolution.numerator}/${resolution.denominator} s`;
    }

    finalize(): void {
        for (const targets of this.unresolvedReferenceTargets.values()) {
            for (const symbol of targets.values()) {
                const references = this.forwardReferences.get(symbol);

                if (!references) {
                    this.reportUnknownType(symbol.name);
                    continue;
                }

                for (const reference of references) {
                    this.reportUnknownType(reference);
                }
            }
        }
    }
}

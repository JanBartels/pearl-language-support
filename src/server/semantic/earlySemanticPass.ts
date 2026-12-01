// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstKind } from '../ast/astKind';
import type { CompilerConstantExpressionNode } from '../ast/preproc/compilerConstantExpressionNode';
import type { EvaluatedCompilerConstant } from './compilerConstantExpressionEvaluator';
import type { DefineDeclarationNode } from '../ast/preproc/defineDeclarationNode';
import type { AstNode } from '../ast/astNode';
import type { ModuleNode } from '../ast/module/moduleNode';
import type { DclDeclarationNode } from '../ast/problem/declarations/dclDeclarationNode';
import type { DclDeclarationSentenceNode } from '../ast/problem/declarations/dclDeclarationSentenceNode';
import type { ProblemDataAttributeNode } from '../ast/problem/declarations/problemDataAttributeNode';
import type { InitElementNode } from '../ast/problem/declarations/initElementNode';
import type { OperatorDeclarationNode } from '../ast/problem/declarations/operatorDeclarationNode';
import type { ProcedureDeclarationNode } from '../ast/problem/declarations/procedureDeclarationNode';
import type { TaskDeclarationNode } from '../ast/problem/declarations/taskDeclarationNode';
import type { TypeDeclarationNode } from '../ast/problem/declarations/typeDeclarationNode';
import type { ConstantFixedFactorNode } from '../ast/problem/expressions/constantFixedFactorNode';
import type { NamedTypeNode } from '../ast/problem/types/namedTypeNode';
import type { ProblemDataTypeNode } from '../ast/problem/types/problemDataTypeNode';
import type { SpcDeclarationNode } from '../ast/problem/specifications/spcDeclarationNode';
import type { LabeledStatementNode } from '../ast/problem/statements/labeledStatementNode';
import type { RepetitionNode } from '../ast/problem/statements/repetitionNode';
import type { SourceValue } from '../core/sourceValue';
import { DeclarationAnalyzer } from './declarationAnalyzer';
import { checkDataDeclarationShadowing, checkLoopControlVariable } from './declarationConflictValidator';
import { DeclarationIndexer } from './declarationIndexer';
import type { IndexedDeclaration } from './declarationIndex';
import { createEnvironment, introduceSymbol } from './environment';
import type { Environment } from './environment';
import { resolveModuleHeaderControls } from './moduleControlResolver';
import type { ModuleSettingNode, ResolvedModuleHeaderControls } from './moduleControlResolver';
import { createScope, ScopeKind } from './scope';
import { SemanticAnalysisState } from './semanticAnalysisState';
import type { SemanticConstantValue } from './semanticConstantValue';
import { SemanticTypeKind } from './semanticType';
import type { DataObjectSymbol, LoopControlVariableSymbol, ProcedureSymbol, TaskSymbol } from './symbol';
import { SymbolKind } from './symbolKind';
import { resolveSymbolInConstantContext, resolveSymbolInCurrentScope, resolveSymbol } from './symbolResolver';

type ProcedureHeader = Pick<ProcedureDeclarationNode, 'name' | 'global' | 'parameters'>;
type OperatorHeader = Pick<OperatorDeclarationNode, 'keyword' | 'parameters'>;
type TaskHeader = Pick<TaskDeclarationNode, 'name' | 'global' | 'mainKeyword'>;

type ScopeFrame =
    | { readonly kind: ScopeKind.Module; readonly controls: ResolvedModuleHeaderControls }
    | { readonly kind: ScopeKind.Procedure; readonly header: ProcedureHeader; readonly symbol: ProcedureSymbol }
    | { readonly kind: ScopeKind.Operator; readonly header: OperatorHeader }
    | { readonly kind: ScopeKind.Task; readonly header: TaskHeader; readonly symbol: TaskSymbol }
    | { readonly kind: ScopeKind.Block }
    | { readonly kind: ScopeKind.Repetition; readonly variable: SourceValue<string> | undefined;
        readonly symbol: LoopControlVariableSymbol | undefined };

export type EarlyConstantLookup =
    | { readonly kind: 'constant'; readonly symbol: DataObjectSymbol; readonly value: SemanticConstantValue }
    | { readonly kind: 'not-constant' | 'unknown' | 'deferred' };

type UnavailableName = { readonly kind: 'reservation' } | { readonly kind: 'indexed'; readonly entry: IndexedDeclaration };

export type EarlyDeclarationDecision = {
    readonly node: TypeDeclarationNode | DclDeclarationSentenceNode | DefineDeclarationNode;
    readonly status: 'analyzed' | 'deferred';
};

/** Source-order orchestration only. The parser will supply completed productions
 * and scope headers; this class does not traverse statements or evaluate expressions. */
export class EarlySemanticPass {
    private readonly indexer = new DeclarationIndexer();
    private readonly declarations = new DeclarationAnalyzer();
    private readonly frames: ScopeFrame[] = [];
    private current: Environment;

    constructor(readonly state: SemanticAnalysisState = new SemanticAnalysisState()) {
        this.current = state.initialTranslationUnitEnvironment;
    }

    get environment(): Environment { return this.current; }

    enterModule(keyword: SourceValue<string>, settings: readonly ModuleSettingNode[]): void {
        this.state.assertEarlyAnalysisOpen();
        if (this.current.scope !== this.state.translationUnitScope || this.frames.length) {
            throw new Error('Cannot enter MODULE inside another scope.');
        }
        const controls = resolveModuleHeaderControls(keyword, settings);
        this.open({ kind: ScopeKind.Module, controls });
        this.state.moduleConfigurationsByScope.set(this.requireEnvironment().scope, controls.configuration);
    }

    enterProcedure(header: ProcedureHeader): void {
        const outer = this.requireModuleEnvironment();
        const symbol = this.indexer.indexProcedureHeader(header, outer.scope, this.state);
        if (this.state.declarationIndex.lookupInScope(outer.scope, symbol.name.value)?.name === symbol.name) {
            this.current = introduceSymbol(outer, symbol);
        }
        this.open({ kind: ScopeKind.Procedure, header, symbol });
        this.introduceParameters(header.parameters);
    }

    enterOperator(header: OperatorHeader): void {
        this.requireModuleEnvironment();
        this.open({ kind: ScopeKind.Operator, header });
        this.introduceParameters(header.parameters);
    }

    private introduceParameters(parameters: ProcedureHeader['parameters']): void {
        this.indexer.indexFormalParameters(parameters, this.requireEnvironment().scope, this.state);
        for (const parameter of parameters) {
            for (const name of parameter.identifiers?.identifiers ?? []) {
                const indexed = this.state.parameterSymbols.get(name);
                if (indexed) this.current = introduceSymbol(this.requireEnvironment(), indexed);
            }
        }
    }

    enterTask(header: TaskHeader): void {
        const outer = this.requireModuleEnvironment();
        const symbol = this.indexer.indexTaskHeader(header, outer.scope, this.state);
        if (this.state.declarationIndex.lookupInScope(outer.scope, symbol.name.value)?.name === symbol.name) {
            this.current = introduceSymbol(outer, symbol);
        }
        this.open({ kind: ScopeKind.Task, header, symbol });
    }

    enterBlock(): void {
        this.requireModuleEnvironment();
        this.open({ kind: ScopeKind.Block });
    }

    enterRepetition(variable: SourceValue<string> | undefined): void {
        const outer = this.requireModuleEnvironment();
        const scope = createScope(ScopeKind.Repetition, outer.scope);
        const symbol = this.indexer.indexLoopControlVariable(variable, scope, this.state);
        this.frames.push({ kind: ScopeKind.Repetition, variable, symbol });
        this.current = createEnvironment(scope, outer);
        if (symbol && variable && !checkLoopControlVariable(variable, this.state)) {
            this.current = introduceSymbol(this.current, symbol);
        }
    }

    /** Close a scope using the exact AST node eventually produced for its header. */
    leaveScope(node: AstNode): void {
        const environment = this.requireEnvironment();
        const frame = this.frames[this.frames.length - 1];
        if (!frame) throw new Error('No open early semantic scope.');
        switch (frame.kind) {
            case ScopeKind.Module: {
                if (node.kind !== AstKind.Module || (node as ModuleNode).keyword !== frame.controls.keyword) {
                    throw new Error('MODULE does not match the early header.');
                }
                this.state.earlyModuleHeaders.set(node as ModuleNode, frame.controls);
                break;
            }
            case ScopeKind.Procedure: {
                const procedure = node as ProcedureDeclarationNode;
                if (node.kind !== AstKind.ProcedureDeclaration || procedure.name !== frame.header.name
                    || procedure.global !== frame.header.global || procedure.parameters.length !== frame.header.parameters.length
                    || procedure.parameters.some((p, i) => p !== frame.header.parameters[i])) {
                    throw new Error('PROC does not match the early header.');
                }
                this.state.procedureSymbols.set(procedure, frame.symbol);
                break;
            }
            case ScopeKind.Operator: {
                const operator = node as OperatorDeclarationNode;
                if (node.kind !== AstKind.OperatorDeclaration || operator.keyword !== frame.header.keyword
                    || operator.parameters.length !== frame.header.parameters.length
                    || operator.parameters.some((p, i) => p !== frame.header.parameters[i])) {
                    throw new Error('OPERATOR does not match the early header.');
                }
                break;
            }
            case ScopeKind.Task: {
                const task = node as TaskDeclarationNode;
                if (node.kind !== AstKind.TaskDeclaration || task.name !== frame.header.name
                    || task.global !== frame.header.global || task.mainKeyword !== frame.header.mainKeyword) {
                    throw new Error('TASK does not match the early header.');
                }
                this.state.taskSymbols.set(task, frame.symbol);
                break;
            }
            case ScopeKind.Repetition: {
                const repetition = node as RepetitionNode;
                if (node.kind !== AstKind.Repetition || repetition.forClause?.variable !== frame.variable) {
                    throw new Error('REPEAT does not match the early header.');
                }
                if (frame.symbol) this.state.loopControlSymbols.set(repetition, frame.symbol);
                break;
            }
            case ScopeKind.Block:
                if (node.kind !== AstKind.Block) throw new Error('Expected completed BEGIN block.');
                break;
        }
        this.indexer.associateScope(node, environment.scope, this.state);
        this.indexer.recordIndexedNode(node, environment.scope.parent, this.state);
        this.frames.pop();
        if (!environment.outer) throw new Error('Missing enclosing early semantic environment.');
        this.current = environment.outer;
    }

    /** For non-scope productions only. Children are supplied separately in source order. */
    processNode(node: AstNode): readonly EarlyDeclarationDecision[] {
        const environment = node.kind === AstKind.DefineDeclaration
            ? this.requireEnvironment() : this.requireModuleEnvironment();
        const scope = environment.scope;
        switch (node.kind) {
            case AstKind.Module:
            case AstKind.ProcedureDeclaration:
            case AstKind.OperatorDeclaration:
            case AstKind.TaskDeclaration:
            case AstKind.Block:
            case AstKind.Repetition:
                throw new Error('Scope productions require enter/leave operations.');
            case AstKind.SpcDeclaration:
                this.indexer.reserveSpecificationNames(node as SpcDeclarationNode, scope, this.state);
                return [];
            case AstKind.LabeledStatement:
                this.reserveLabels((node as LabeledStatementNode).labels);
                return [];
        }
        if (this.state.indexedNodes.has(node)) throw new Error('Production was already processed early.');
        this.indexer.indexNode(node, scope, this.state);
        if (node.kind === AstKind.DefineDeclaration) {
            const definition = node as DefineDeclarationNode;
            // A DEFINE cannot wait for the second pass: later directives may
            // already depend on it. Do not silently substitute an outer value
            // or invent a number for an indexed but unavailable operand.
            const accepted = this.state.declarationIndex.lookupInScope(scope, definition.name.value)?.name === definition.name;
            const ready = !accepted || this.checkCompilerConstantOperands(definition.expression, environment, new Set([definition.name]));
            this.current = this.declarations.analyzeEarlyDefineDeclaration(definition, environment, this.state, ready);
            return [{ node: definition, status: 'analyzed' }];
        }
        if (node.kind === AstKind.TypeDeclaration) {
            const type = node as TypeDeclarationNode;
            const eligible = scope.kind === ScopeKind.Module && !type.dimension
                && this.isSimpleType(type.type, environment)
                && !this.hasReservedName(type.name.value, environment, false)
                && !this.hasDeferredReferences(type, environment, new Set([type.name]));
            if (eligible) this.current = this.declarations.analyzeEarlyTypeDeclaration(type, environment, this.state);
            return [{ node: type, status: eligible ? 'analyzed' : 'deferred' }];
        }
        if (node.kind !== AstKind.DclDeclaration) return [];
        const decisions: EarlyDeclarationDecision[] = [];
        const sentences = (node as DclDeclarationNode).declarations;
        // The entire DCL is structurally indexed, but names in later sentences
        // are not source-order prerequisites of this sentence.
        const ownOrLater = new Set(sentences.flatMap(sentence => sentence.identifiers.identifiers));
        for (const sentence of sentences) {
            const before = this.requireEnvironment();
            for (const name of sentence.identifiers.identifiers) checkDataDeclarationShadowing(name, this.state);
            const attribute = this.constantCandidate(sentence);
            const eligible = !!attribute && this.isSimpleType(attribute.type, before)
                && !sentence.identifiers.identifiers.some(name => this.hasReservedName(name.value, before, true))
                && !this.hasDeferredReferences(sentence, before, ownOrLater);
            if (eligible) this.current = this.declarations.analyzeEarlyDclSentence(sentence, before, this.state);
            decisions.push({ node: sentence, status: eligible ? 'analyzed' : 'deferred' });
            for (const name of sentence.identifiers.identifiers) ownOrLater.delete(name);
        }
        return decisions;
    }

    /** A label can precede a compound statement whose AST does not yet exist. */
    reserveLabels(names: readonly SourceValue<string>[]): void {
        const environment = this.requireEnvironment();
        this.indexer.reserveLabels(names, environment.scope, this.state);
    }

    /** No diagnostics or bindings here: directive semantics will use the normal
     * evaluators. A deferred name must never be treated as an absent constant. */
    lookupConstant(name: string): EarlyConstantLookup {
        const environment = this.requireEnvironment();
        const unavailable = this.findUnavailableName(name, environment, true, new Set());
        if (unavailable) {
            // Names which cannot possibly denote a named constant need no full
            // semantic symbol just to answer an existence query. Do not invent
            // a value, type, or symbol for other deferred declarations.
            if (unavailable.kind === 'indexed' && !this.isPotentialConstant(unavailable.entry)) {
                return { kind: 'not-constant' };
            }
            if (unavailable.kind === 'reservation') {
                // An SPC or label alone is not a named constant. If an actual
                // constant candidate competes for the name, however, leave the
                // precedence question to the as-yet-unresolved special rules.
                let possibleConstant = false;
                for (let current: Environment | undefined = environment; current; current = current.outer) {
                    const entry = this.state.declarationIndex.lookupInScope(current.scope, name);
                    if (entry && this.isPotentialConstant(entry)) { possibleConstant = true; break; }
                }
                if (!possibleConstant) return { kind: 'not-constant' };
            }
            return { kind: 'deferred' };
        }
        const symbol = resolveSymbolInConstantContext(environment, name, this.state.namedConstantValues);
        if (!symbol) return { kind: 'unknown' };
        if (symbol.kind === SymbolKind.DataObject) {
            const value = this.state.namedConstantValues.get(symbol);
            if (value) return { kind: 'constant', symbol, value };
        }
        return { kind: 'not-constant' };
    }

    /** Shared readiness check for source-order directive expressions. Unlike
     * DEFINE, a conditional has no newly indexed declaration to exclude. */
    evaluateCompilerConditionExpression(expression: CompilerConstantExpressionNode,
        keyword: SourceValue<string>): EvaluatedCompilerConstant | undefined {
        const environment = this.requireEnvironment();
        if (!this.checkCompilerConstantOperands(expression, environment, new Set())) return undefined;
        return this.state.evaluateCompilerConstantExpression(expression, environment, keyword);
    }

    finish(): SemanticAnalysisState {
        this.state.assertEarlyAnalysisOpen();
        if (this.current.scope !== this.state.translationUnitScope || this.frames.length) {
            throw new Error('Early semantic scopes are still open.');
        }
        return this.state;
    }

    private requireEnvironment(): Environment {
        this.state.assertEarlyAnalysisOpen();
        return this.current;
    }

    private requireModuleEnvironment(): Environment {
        const environment = this.requireEnvironment();
        if (environment.scope === this.state.translationUnitScope) {
            throw new Error('No active module scope.');
        }
        return environment;
    }

    private open(frame: ScopeFrame): void {
        this.frames.push(frame);
        this.current = createEnvironment(createScope(frame.kind, this.current.scope), this.current);
    }

    /** Syntactic prerequisites only; InitializationResolver is authoritative
     * for the actual named-constant eligibility and the evaluated value. */
    private constantCandidate(sentence: DclDeclarationSentenceNode): ProblemDataAttributeNode | undefined {
        if (sentence.dimension || sentence.attribute?.kind !== AstKind.ProblemDataAttribute) return undefined;
        const attribute = sentence.attribute as ProblemDataAttributeNode;
        return attribute.inv && attribute.initialization && attribute.type
            && (attribute.type.kind === AstKind.SimpleType || attribute.type.kind === AstKind.NamedType)
            ? attribute : undefined;
    }

    private isPotentialConstant(entry: IndexedDeclaration): boolean {
        return entry.kind === SymbolKind.DataObject
            && (!entry.dataSentence || !!this.constantCandidate(entry.dataSentence));
    }

    /** A conservative scalar-type subset, not a second named-constant classifier. */
    private isSimpleType(type: ProblemDataTypeNode | undefined, environment: Environment): boolean {
        if (!type) return false;
        if (type.kind === AstKind.SimpleType) return true;
        if (type.kind !== AstKind.NamedType) return false;
        const symbol = resolveSymbol(environment, (type as NamedTypeNode).name.value);
        if (!symbol || symbol.kind !== SymbolKind.Type) return true; // regular resolver diagnoses it, if not deferred
        const definition = this.state.typeDefinitions.get(symbol);
        const actual = definition && this.state.resolveUnderlyingType(definition);
        // An early, already visible TYPE may be invalid. Its missing definition
        // is not a pending forward reference; use ordinary recovery semantics.
        return actual === undefined || [SemanticTypeKind.Fixed, SemanticTypeKind.Float, SemanticTypeKind.Bit,
            SemanticTypeKind.Character, SemanticTypeKind.Clock, SemanticTypeKind.Duration].includes(actual.kind);
    }

    private hasReservedName(name: string, environment: Environment, includeOuter: boolean): boolean {
        for (let current: Environment | undefined = environment; current; current = includeOuter ? current.outer : undefined) {
            if (this.state.declarationIndex.lookupReservedName(current.scope, name)) return true;
        }
        return false;
    }

    /** Readiness only. The actual lookup, diagnostics and value evaluation are
     * still performed by the existing resolvers. Check each source reference,
     * including identifier-valued INIT elements which are not child AST nodes. */
    private hasDeferredReferences(node: AstNode, environment: Environment, own: ReadonlySet<SourceValue<string>>): boolean {
        if (node.kind === AstKind.NamedType) {
            return !!this.findUnavailableName((node as NamedTypeNode).name.value, environment, false, own);
        }
        if (node.kind === AstKind.ConstantFixedFactor) {
            const operand = (node as ConstantFixedFactorNode).operand;
            if (operand.kind === 'identifier' && this.findUnavailableName(operand.identifier.value, environment, true, own)) return true;
        }
        if (node.kind === AstKind.InitElement) {
            const value = (node as InitElementNode).value;
            if (value.kind === 'identifier' && this.findUnavailableName(value.identifier.value, environment, true, own)) return true;
        }
        return node.getChildren().some(child => this.hasDeferredReferences(child, environment, own));
    }

    private checkCompilerConstantOperands(node: AstNode, environment: Environment, own: ReadonlySet<SourceValue<string>>): boolean {
        if (node.kind === AstKind.ConstantFixedFactor) {
            const operand = (node as ConstantFixedFactorNode).operand;
            if (operand.kind === 'identifier') {
                const unavailable = this.findUnavailableName(operand.identifier.value, environment, true, own);
                if (unavailable) {
                    const lookup = this.lookupConstant(operand.identifier.value);
                    if (lookup.kind === 'not-constant') this.state.reportExpectedNamedFixedConstant(operand.identifier);
                    else this.state.reportDeferredCompilerConstant(operand.identifier);
                    return false;
                }
            }
        }
        return node.getChildren().every(child => this.checkCompilerConstantOperands(child, environment, own));
    }

    private findUnavailableName(name: string, environment: Environment, constantContext: boolean,
        own: ReadonlySet<SourceValue<string>>): UnavailableName | undefined {
        for (let current: Environment | undefined = environment; current; current = current.outer) {
            const index = this.state.declarationIndex;
            if (index.lookupReservedName(current.scope, name)) return { kind: 'reservation' };
            const entry = index.lookupInScope(current.scope, name);
            const visible = resolveSymbolInCurrentScope(current, name);
            if (entry && !this.state.rejectedDataDeclarations.has(entry.name)
                && !this.state.rejectedLoopControlVariables.has(entry.name)
                && !own.has(entry.name) && visible?.name !== entry.name
                // A failed but completed early declaration will not be replayed
                // into a new symbol by the second pass (Paket 05).
                && !(entry.dataSentence && this.state.earlyDeclarations.has(entry.dataSentence))
                && !(entry.defineDeclaration && this.state.earlyDeclarations.has(entry.defineDeclaration))) {
                return { kind: 'indexed', entry };
            }
            if (visible && (!constantContext || visible.kind !== SymbolKind.Parameter)) return undefined;
        }
        return undefined;
    }
}

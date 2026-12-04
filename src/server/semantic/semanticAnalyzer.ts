// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { enclosingCallableBody } from './callableBody';
import { matchOperatorStructureOperand } from './operatorOperandTypeComparison';
import type { CallValidation } from './semanticCallModel';
import { procedureAddressType } from './procedureAddressType';
import { AstKind } from '../ast/astKind';
import type { DefineDeclarationNode } from '../ast/preproc/defineDeclarationNode';
import type { AstNode } from '../ast/astNode';
import { SourceValue } from '../core/sourceValue';
import type { CommentToken } from '../lexer/token';
import type { ModuleNode } from '../ast/module/moduleNode';
import { TypeDeclarationNode } from '../ast/problem/declarations/typeDeclarationNode';
import { DclDeclarationNode } from '../ast/problem/declarations/dclDeclarationNode';
import { TaskDeclarationNode } from '../ast/problem/declarations/taskDeclarationNode';
import { OperatorDeclarationNode } from '../ast/problem/declarations/operatorDeclarationNode';
import { ProcedureDeclarationNode } from '../ast/problem/declarations/procedureDeclarationNode';
import { SpcProcedureAttributeNode } from '../ast/problem/specifications/spcProcedureAttributeNode';
import { ReturnStatementNode } from '../ast/problem/statements/returnStatementNode';
import { AssignmentNode } from '../ast/problem/statements/assignmentNode';
import { IfStatementNode } from '../ast/problem/statements/ifStatementNode';
import { CaseStatementNode } from '../ast/problem/statements/caseStatementNode';
import type { CaseAlternativeNode } from '../ast/problem/statements/caseAlternativeNode';
import { LiteralExpressionNode } from '../ast/problem/expressions/literalExpressionNode';
import { NameExpressionNode } from '../ast/problem/expressions/nameExpressionNode';
import { ParenthesizedExpressionNode } from '../ast/problem/expressions/parenthesizedExpressionNode';
import type { ExpressionNode } from '../ast/problem/expressions/expressionNode';
import { classifyObjectExpressionInfo, classifyReferenceTransferSourceInfo, expressionSource } from './expressionObject';
import { NameAccessProtectionCollector } from './nameAccessProtectionCollector';
import { validateProcedureActualParameters, validateBuiltinIdentificationParameters } from './procedureActualParameterValidator';
import { matchBuiltinSignature } from './builtins/builtinSignature';
import { ProcedureParameterNameIndex } from './procedureParameterNameIndex';
import { SynchronizationStatementNode } from '../ast/problem/statements/synchronizationStatementNode';
import { SemaSetStatementNode } from '../ast/problem/statements/semaSetStatementNode';
import { TaskingStatementNode } from '../ast/problem/statements/taskingStatementNode';
import { TaskingStatementValidator } from './taskingStatementValidator';
import { InterruptStatementNode } from '../ast/problem/statements/interruptStatementNode';
import { InterruptStatementValidator } from './interruptStatementValidator';
import { DationControlStatementNode } from '../ast/problem/statements/dationControlStatementNode';
import { DationControlStatementValidator } from './dationControlStatementValidator';
import { BinaryTransferStatementNode } from '../ast/problem/statements/binaryTransferStatementNode';
import { BasicTransferStatementNode } from '../ast/problem/statements/basicTransferStatementNode';
import { FormattedIoStatementNode } from '../ast/problem/statements/formattedIoStatementNode';
import { FormatDeclarationNode } from '../ast/problem/declarations/formatDeclarationNode';
import { FormattedIoStatementValidator } from './formattedIoStatementValidator';
import { BinaryTransferStatementValidator } from './binaryTransferStatementValidator';
import { BasicTransferStatementValidator } from './basicTransferStatementValidator';
import { CallStatementNode } from '../ast/problem/statements/callStatementNode';
import { RepetitionNode } from '../ast/problem/statements/repetitionNode';
import { RepetitionExpressionClauseNode } from '../ast/problem/statements/repetitionExpressionClauseNode';
import { SpcTaskAttributeNode } from "../ast/problem/specifications/spcTaskAttributeNode";
import { SpcDeclarationNode } from '../ast/problem/specifications/spcDeclarationNode';
import { SpcDeclarationSentenceNode } from '../ast/problem/specifications/spcDeclarationSentenceNode';
import { SpcProblemDataAttributeNode } from '../ast/problem/specifications/spcProblemDataAttributeNode';
import { SpcSemaAttributeNode } from '../ast/problem/specifications/spcSemaAttributeNode';
import { SpcBoltAttributeNode } from '../ast/problem/specifications/spcBoltAttributeNode';
import { SpcDationAttributeNode } from '../ast/problem/specifications/spcDationAttributeNode';
import { SpcInterruptAttributeNode } from '../ast/problem/specifications/spcInterruptAttributeNode';
import type { OneIdentifierOrListNode } from '../ast/problem/identifiers/oneIdentifierOrListNode';
import { DimensionAttributeNode } from '../ast/problem/dimensions/dimensionAttributeNode';
import type { VirtualDimensionListNode } from '../ast/problem/dimensions/virtualDimensionListNode';
import { createEnvironment, introduceSymbol } from './environment';
import type { Environment } from './environment';
import { SemanticContext } from './semanticContext';
import { validateShellProcedures } from './shellProcedureValidator';
import { resolveLabels } from './labelResolver';
import { resolveModuleControls } from './moduleControlResolver';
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
    GlobalSymbolAttribute,
    ParameterSymbol,
    ProcedureSymbol,
    SemanticSymbol,
    TaskSymbol
} from './symbol';
import { SymbolKind } from './symbolKind';
import { resolveSymbol, resolveSymbolInCurrentScope } from './symbolResolver';
import { lookupBuiltin } from './builtins/builtinCatalog';
import {
    isValueTransferCompatible,
    isAssignmentValueCompatible,
    characterTruncationForValueTransfer,
    isNilAssignableTo,
    checkReferenceTransfer,
    resolveReferenceTransferType
} from './semanticTypeComparison';
import { acceptsBuiltinArity, builtinExpectedArity } from './builtins/builtinSignature';
import { ScopeKind } from './scope';
import type { MutableScope, Scope } from './scope';
import { DeclarationIndexer } from './declarationIndexer';
import { validateDataDeclarationShadowing, validateLoopControlVariables } from './declarationConflictValidator';
import { SemanticAnalysisState } from './semanticAnalysisState';
import type { SemanticAnalysisOptions } from './semanticAnalysisState';
import {
    DeclarationAnalyzer,
    containedSynchronizationType,
    dationClassFromValue,
    dationDirectionFromValue,
    globalSymbolAttribute
} from './declarationAnalyzer';

export type { SemanticAnalysisOptions } from './semanticAnalysisState';

export class SemanticAnalyzer {
    private readonly declarationAnalyzer = new DeclarationAnalyzer();
    private readonly declarationIndexer = new DeclarationIndexer();

    analyze(root: AstNode, comments: readonly CommentToken[] = [],
        options: SemanticAnalysisOptions = {}): SemanticContext {
        return this.analyzeWithState(root, new SemanticAnalysisState(options), comments);
    }

    /** Complete a compilation with the same state and AST identities used by an
     * optional earlier pass. The state is consumed once, not reused across edits. */
    analyzeWithState(root: AstNode, state: SemanticAnalysisState,
        comments: readonly CommentToken[] = []): SemanticContext {
        state.beginCompletion();
        state.setProcedureParameterNameIndex(new ProcedureParameterNameIndex(root, comments));

        this.indexNode(root, state.translationUnitScope, state);
        validateDataDeclarationShadowing(state);
        validateLoopControlVariables(state);
        // Labels share the DeclarationIndex with other names, but their GOTO
        // references are resolved after indexing to permit forward jumps.
        const labels = resolveLabels(root, state.scopes, state.declarationIndex);
        state.diagnostics.push(...labels.diagnostics);
        for (const [source, symbol] of labels.bindings) state.bind(source, symbol);
        this.collectModuleConfigurations(root, state);
        this.validateModuleDeclarationOrder(root, state);
        this.validateSingleModulePerTranslationUnit(root, state);
        this.analyzeNode(root, state.initialTranslationUnitEnvironment, state);
        this.validateShellModules(root, state);
        state.finalize();
        // Bound access paths are analyzed here, not by the LSP. The same
        // object-protection semantics are used for assignment diagnostics.
        state.nameAccessProtections = new NameAccessProtectionCollector().collect(
            root, state.bindings, type => state.resolveUnderlyingType(type)
        );

        return state.createContext();
    }

    /** The parser retains all modules for recovery; RTOS-UH compiles one per source file. */
    private validateSingleModulePerTranslationUnit(root: AstNode, state: SemanticAnalysisState): void {
        if (root.kind !== AstKind.TranslationUnit) return;

        let seenModule = false;
        for (const node of root.getChildren()) {
            if (node.kind !== AstKind.Module) continue;
            if (seenModule) {
                state.reportSecondModuleInTranslationUnit((node as ModuleNode).keyword);
            }
            seenModule = true;
        }
    }

    /**
     * Check the RTOS-UH module-level declaration order independently of parsing
     * and indexing. Keeping all nodes in the AST allows further diagnostics and
     * stable editor navigation even after an out-of-order DCL.
     */
    private validateModuleDeclarationOrder(root: AstNode, state: SemanticAnalysisState): void {
        const modules = root.kind === AstKind.Module
            ? [root as ModuleNode]
            : root.kind === AstKind.TranslationUnit
                ? root.getChildren().filter((child): child is ModuleNode => child.kind === AstKind.Module)
                : [];

        for (const module of modules) {
            const problemPart = module.getChildren().find(child => child.kind === AstKind.ProblemPart);
            if (!problemPart) continue;

            let definitionsStarted = false;
            for (const child of problemPart.getChildren()) {
                if (child.kind === AstKind.ProcedureDeclaration || child.kind === AstKind.TaskDeclaration) {
                    definitionsStarted = true;
                } else if (definitionsStarted && child.kind === AstKind.DclDeclaration) {
                    state.reportDeclarationAfterProcedureOrTask((child as DclDeclarationNode).keyword);
                }
            }
        }
    }

    private validateShellModules(root: AstNode, state: SemanticAnalysisState): void {
        const modules = root.kind === AstKind.Module
            ? [root as ModuleNode]
            : root.getChildren().filter((child): child is ModuleNode => child.kind === AstKind.Module);

        for (const module of modules) {
            const scope = state.scopes.get(module);
            const acceptedProcedures = new Map<ProcedureDeclarationNode, ProcedureSymbol>();
            if (scope) {
                for (const [node, symbol] of state.procedureSymbols) {
                    if (state.declarationIndex.lookupInScope(scope, node.name.value)?.name === node.name) {
                        acceptedProcedures.set(node, symbol);
                    }
                }
            }
            const result = validateShellProcedures(module, acceptedProcedures);
            state.diagnostics.push(...result.diagnostics);
            for (const [source, symbol] of result.bindings) {
                state.bind(source, symbol);
            }
            for (const [procedure, command] of result.commandsByProcedure) {
                state.shellCommandsByProcedure.set(procedure, command);
            }
        }
    }

    private collectModuleConfigurations(root: AstNode, state: SemanticAnalysisState): void {
        const resolved = resolveModuleControls(root, state.earlyModuleHeaders);
        state.diagnostics.push(...resolved.diagnostics);

        for (const [module, configuration] of resolved.configurations) {
            state.moduleConfigurations.set(module, configuration);
            const scope = state.scopes.get(module);
            if (scope) state.moduleConfigurationsByScope.set(scope, configuration);
        }
    }

    private indexNode(node: AstNode, parentScope: Scope | undefined, state: SemanticAnalysisState): void {
        const scope = this.declarationIndexer.indexNode(node, parentScope, state);
        for (const child of node.getChildren()) {
            this.indexNode(child, scope, state);
        }
    }

    private analyzeNode(
        node: AstNode,
        environment: Environment | undefined,
        state: SemanticAnalysisState
    ): Environment | undefined {
        if (node.kind === AstKind.ProcedureDeclaration) {
            if (!environment) {
                throw new Error('PROC declaration without semantic environment.');
            }
            return this.analyzeProcedureDeclaration(
                node as ProcedureDeclarationNode, environment, state
            );
        }

        if (node.kind === AstKind.OperatorDeclaration) {
            if (!environment) throw new Error('OPERATOR declaration without semantic environment.');
            const operator = node as OperatorDeclarationNode;
            const scope = state.scopes.get(operator);
            if (!scope) throw new Error('OPERATOR declaration without semantic scope.');
            const resultType = operator.resultType
                ? state.typeResolver.resolveProcedureResultType(operator.resultType, environment)
                : undefined;
            const parameterTypes = this.resolveFormalParameterTypes(operator.parameters, environment, state);
            // The parser deliberately accepts the language-report grammar. RTOS-UH
            // rejects named operators and unary signs (OPERATOR11/O28, OPERATOR12/P22).
            // Other unary symbols have not yet been isolated in compiler probes.
            const signature = this.callableParameterSignature(operator.parameters, parameterTypes);
            const name = operator.operator;
            const named = name !== undefined && /^[A-Za-z]/.test(name.value);
            const unarySign = (name?.value === '-' || name?.value === '+') && signature.length === 1;
            const unsupported = named || unarySign;
            if (unsupported && name && operator.returnsKeyword && operator.resultType) {
                state.reportUnsupportedOperatorDeclaration(name, named);
            }
            // Keep the AST, operand scope and body analysis for editor recovery,
            // but never introduce an unsupported declaration into overload lookup.
            const outerEnvironment = unsupported ? environment
                : state.operatorDeclarations.introduce(environment, operator, signature, resultType);
            if (state.operatorDeclarations.get(operator)) state.callCollector.body(operator);
            this.analyzeCallableBody(operator, scope, outerEnvironment, parameterTypes, resultType, state);
            return outerEnvironment;
        }

        if (node.kind === AstKind.TaskDeclaration) {
            if (!environment) {
                throw new Error('TASK declaration without semantic environment.');
            }

            return this.analyzeTaskDeclaration(
                node as TaskDeclarationNode,
                environment,
                state
            );
        }

        if (node.kind === AstKind.CaseStatement) {
            if (!environment) return environment;
            this.analyzeCaseStatement(node as CaseStatementNode, environment, state);
            return this.analyzeChildren(node, environment, state);
        }

        if (node.kind === AstKind.IfStatement) {
            if (!environment) return environment;
            const statement = node as IfStatementNode;
            if (statement.condition) {
                this.analyzeBitCondition(
                    statement.condition, statement.conditionTokens[0] ?? statement.ifKeyword,
                    'IF', environment, state
                );
            }
            return this.analyzeChildren(node, environment, state);
        }

        if (node.kind === AstKind.FormatDeclaration) {
            if (environment) {
                const declaration = node as FormatDeclarationNode;
                const symbol = state.formatSymbols.get(declaration.name);
                if (symbol) state.bind(declaration.name, symbol);
                if (declaration.formats) new FormattedIoStatementValidator().validateFormats(
                    declaration.formats, environment, state);
            }
            return environment;
        }

        if (node.kind === AstKind.FormattedIoStatement) {
            if (environment) new FormattedIoStatementValidator().validateStatement(
                node as FormattedIoStatementNode, environment, state);
            return environment;
        }

        if (node.kind === AstKind.BinaryTransferStatement) {
            if (environment) new BinaryTransferStatementValidator().validate(
                node as BinaryTransferStatementNode, environment, state);
            return environment;
        }

        if (node.kind === AstKind.BasicTransferStatement) {
            if (environment) new BasicTransferStatementValidator().validate(
                node as BasicTransferStatementNode, environment, state);
            return environment;
        }

        if (node.kind === AstKind.DationControlStatement) {
            if (environment) new DationControlStatementValidator().validate(
                node as DationControlStatementNode, environment, state);
            return environment;
        }

        if (node.kind === AstKind.InterruptStatement) {
            if (environment) new InterruptStatementValidator().validate(
                node as InterruptStatementNode, environment, state);
            return environment;
        }

        if (node.kind === AstKind.TaskingStatement) {
            if (environment) new TaskingStatementValidator().validate(node as TaskingStatementNode, environment, state);
            return environment;
        }

        if (node.kind === AstKind.SemaSetStatement) {
            if (environment) this.analyzeSemaSetStatement(node as SemaSetStatementNode, environment, state);
            return environment;
        }

        if (node.kind === AstKind.SynchronizationStatement) {
            if (environment) {
                this.analyzeSynchronizationStatement(
                    node as SynchronizationStatementNode, environment, state);
            }
            return environment;
        }

        if (node.kind === AstKind.Assignment) {
            if (!environment) throw new Error('Assignment without semantic environment.');
            this.analyzeAssignment(node as AssignmentNode, environment, state);
            return environment;
        }

        if (node.kind === AstKind.ReturnStatement) {
            if (!environment) return environment;
            const expected = state.procedureReturnTypeStack[state.procedureReturnTypeStack.length - 1];
            this.analyzeReturnStatement(node as ReturnStatementNode, environment, expected, state);
            return environment;
        }

        if (node.kind === AstKind.CallStatement) {
            if (!environment) throw new Error('CALL without semantic environment.');
            return this.analyzeCallStatement(node as CallStatementNode, environment, state);
        }

        if (node.kind === AstKind.Repetition) {
            if (!environment) {
                throw new Error('REPEAT statement without semantic environment.');
            }

            return this.analyzeRepetition(node as RepetitionNode, environment, state);
        }

        const scope = state.scopes.get(node);

        if (scope) {
            const innerEnvironment = createEnvironment(scope, environment);
            this.analyzeChildren(node, innerEnvironment, state);

            /*
             * Deklarationen eines inneren Scopes dürfen nach dessen Verlassen nicht in den äußeren
             * Environment-Zustand gelangen.
             */
            return environment;
        }

        switch (node.kind) {
            case AstKind.DefineDeclaration:
                if (!environment) throw new Error('DEFINE declaration without semantic environment.');
                return this.declarationAnalyzer.analyzeDefineDeclaration(node as DefineDeclarationNode, environment, state);

            case AstKind.TypeDeclaration:
                if (!environment) {
                    throw new Error('TYPE declaration without semantic environment.');
                }

                return this.declarationAnalyzer.analyzeTypeDeclaration(node as TypeDeclarationNode, environment, state);

            case AstKind.DclDeclaration:
                if (!environment) {
                    throw new Error('DCL declaration without semantic environment.');
                }

                return this.declarationAnalyzer.analyzeDclDeclaration(node as DclDeclarationNode, environment, state);

            case AstKind.SpcDeclaration:
                if (!environment) {
                    throw new Error('SPC specification without semantic environment.');
                }

                return this.analyzeSpcDeclaration(node as SpcDeclarationNode, environment, state);

            default:
                return this.analyzeChildren(node, environment, state);
        }
    }

    /** IF and REPEAT/WHILE share the same condition typing rules.
     * REF dereferencing and context-dependent LENGTH are not fully modeled;
     * do not infer errors for those unresolved cases.
     */
    private analyzeBitCondition(
        expression: ExpressionNode,
        source: SourceValue<string>,
        clause: 'IF' | 'WHILE',
        environment: Environment,
        state: SemanticAnalysisState
    ): void {
        const type = state.expressionTypeResolver.resolve(expression, environment);
        const effective = type && state.resolveUnderlyingType(type);
        if (effective && effective.kind !== SemanticTypeKind.Reference
            && effective.kind !== SemanticTypeKind.VoidReference
            && (effective.kind !== SemanticTypeKind.Bit
                || (effective.length !== undefined && effective.length !== 1))) {
            if (clause === 'IF') state.reportInvalidIfCondition(source);
            else state.reportInvalidWhileCondition(source);
        }
    }

    /** FROM, BY and TO are FIXED expressions. Undefined types (e.g. from an
     * unsupported construct or contextual REF conversion) are left undecided;
     * their own expression diagnostics remain authoritative.
     */
    private analyzeRepetitionFixedExpression(
        clause: RepetitionExpressionClauseNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): void {
        if (!clause.expression) return;
        const type = state.expressionTypeResolver.resolve(clause.expression, environment);
        const effective = type && state.resolveUnderlyingType(type);
        if (effective && effective.kind !== SemanticTypeKind.Reference
            && effective.kind !== SemanticTypeKind.VoidReference
            && effective.kind !== SemanticTypeKind.Fixed) {
            state.reportInvalidRepetitionFixedExpression(
                clause.expressionTokens[0] ?? clause.keyword,
                clause.keyword.value as 'FROM' | 'BY' | 'TO'
            );
        }
    }

    /** CASE expressions are always read with the shared expression grammar.
     * Positional ALT requires FIXED; indexed ALT accepts FIXED or CHAR(1).
     * Explicit ALT bounds must be compile-time constants of the selector type.
     */
    private analyzeCaseStatement(
        statement: CaseStatementNode, environment: Environment, state: SemanticAnalysisState
    ): void {
        const type = state.expressionTypeResolver.resolve(statement.selector, environment);
        const underlying = type && state.resolveUnderlyingType(type);
        // RTOS-UH 5.6.2.3: a typed REF is automatically dereferenced in
        // value contexts. CASE compares the referenced value, not the address.
        // Keep the expression's recorded type as REF for Hover/navigation;
        // only the CASE selector check uses the value type.
        const effective = underlying?.kind === SemanticTypeKind.Reference
            ? state.resolveUnderlyingType(underlying.target) : underlying;
        const indexed = statement.alternatives.some(alt => alt.caseListTokens !== undefined);
        // RTOS-UH restricts CASE to FIXED(15) (not FIXED(31)) or,
        // for indexed CASE, CHAR(1). Resolve the effective precision here
        // without changing the type representation of a declaration.
        const valid = effective?.kind === SemanticTypeKind.Fixed
                && (effective.precision ?? 15) === 15
            || (indexed && effective?.kind === SemanticTypeKind.Character
                && (effective.length === 1 || effective.length === undefined));
        if (effective && !valid) {
            state.reportCaseProblem(SemanticDiagnosticCode.InvalidCaseSelector,
                statement.selectorTokens[0] ?? statement.caseKeyword,
                indexed ? 'CASE selector must have type FIXED(15) or CHAR(1).'
                    : 'Positional CASE selector must have type FIXED(15).');
        }

        // One index interval per valid ALT range. Do not enumerate FIXED values:
        // even FIXED(31) ranges can cover many millions of integers.
        // This collection belongs to this CASE statement only (not its nested CASEs).
        const occupied: Array<{
            alternative: CaseAlternativeNode;
            lower: bigint | string;
            upper: bigint | string;
            source: SourceValue<string>;
        }> = [];
        for (const alternative of statement.alternatives) {
            for (const range of alternative.ranges) {
                // A bad selector has its own diagnostic. Do not turn otherwise
                // valid ALT constants into misleading secondary type errors.
                const lower = this.analyzeCaseBound(range.lower, valid ? effective : undefined, environment, state);
                const explicitUpper = this.analyzeCaseBound(range.upper, valid ? effective : undefined, environment, state);
                const upper = range.colon ? explicitUpper : lower;
                // Nonconstant/ill-typed/incomplete ranges have their own diagnostics.
                // Never claim that their unknown values overlap another ALT.
                if (lower === undefined || upper === undefined
                    || typeof lower !== typeof upper) continue;
                if (lower > upper) {
                    if (range.colon) {
                        state.reportCaseProblem(SemanticDiagnosticCode.InvalidCaseRange, range.colon,
                            'The lower bound of the ALT range exceeds its upper bound.');
                    }
                    continue;
                }
                if (!range.lower) continue;
                const source = this.caseBoundSource(range.lower);
                const overlaps = (other: (typeof occupied)[number]): boolean =>
                    typeof lower === typeof other.lower
                    && lower <= other.upper && other.lower <= upper;
                // A competing branch is more serious than redundant coverage
                // in the current branch. Report at most one diagnostic per bound.
                const previous = occupied.find(other =>
                    other.alternative !== alternative && overlaps(other))
                    ?? occupied.find(overlaps);
                if (previous) {
                    const display = (value: bigint | string): string =>
                        typeof value === 'string' ? `'${value.replace(/'/g, "''")}'` : value.toString();
                    const label = range.colon
                        ? `ALT range ${display(lower)}:${display(upper)}`
                        : `ALT selection value ${display(lower)}`;
                    const sameAlternative = previous.alternative === alternative;
                    state.reportOverlappingCaseAlternative(source, previous.source,
                        sameAlternative
                            ? `${label} overlaps a selection already covered by this ALT alternative.`
                            : `${label} overlaps another ALT alternative.`,
                        sameAlternative);
                }
                // Keep overlapping intervals too, for future diagnostics: the next
                // interval must be compared against every earlier declaration.
                occupied.push({ alternative, lower, upper, source });
            }
        }
    }

    private analyzeCaseBound(
        expression: ExpressionNode | undefined, selector: SemanticType | undefined,
        environment: Environment, state: SemanticAnalysisState
    ): bigint | string | undefined {
        if (!expression) return undefined;
        const type = state.expressionTypeResolver.resolve(expression, environment);
        const effective = type && state.resolveUnderlyingType(type);
        if (!effective) return undefined;
        const isFixed = effective.kind === SemanticTypeKind.Fixed;
        const isChar = effective.kind === SemanticTypeKind.Character
            && (effective.length === undefined || effective.length === 1);
        const matchesSelector = !selector
            || selector.kind === SemanticTypeKind.Fixed && isFixed
            || selector.kind === SemanticTypeKind.Character && isChar;
        const source = this.caseBoundSource(expression);
        if (!matchesSelector || (!isFixed && !isChar)) {
            state.reportCaseProblem(SemanticDiagnosticCode.InvalidCaseAlternativeType, source,
                'ALT constant must match the CASE selector type (FIXED or CHAR(1)).');
            return undefined;
        }
        const value = isFixed ? state.tryEvaluateFixedExpression(expression, environment)
            : state.tryEvaluateCaseCharacter(expression, environment);
        if (value === undefined) {
            state.reportCaseProblem(SemanticDiagnosticCode.NonConstantCaseAlternative, source,
                'ALT selection value must be a constant.');
        }
        return value;
    }

    private caseBoundSource(expression: ExpressionNode): SourceValue<string> {
        // All expression forms, including CLOCK/DURATION constants, must
        // provide a real diagnostic location. A synthetic SourceValue is
        // deliberately ignored by the diagnostic reporter.
        // Keep the location on the inner operand for redundant parentheses,
        // as for the previous CASE-bound source lookup.
        if (expression.kind === AstKind.ParenthesizedExpression) {
            const inner = (expression as ParenthesizedExpressionNode).expression;
            if (inner) return this.caseBoundSource(inner);
        }
        return expressionSource(expression) ?? SourceValue.synthetic('ALT');
    }

    private analyzeTaskDeclaration(
        node: TaskDeclarationNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        const taskScope = state.scopes.get(node);
        if (!taskScope) {
            throw new Error(`TASK '${node.name.value}' has no semantic scope.`);
        }

        const symbol = state.taskSymbols.get(node);
        if (!symbol) {
            throw new Error(`TASK '${node.name.value}' was not indexed.`);
        }

        state.bind(node.name, symbol);

        if (node.priority) {
            const priority = state.evaluateConstantFixedExpression(
                node.priority,
                environment
            );

            if (priority !== undefined
                && (priority < BigInt(1) || priority > BigInt(32767))) {
                state.reportInvalidTaskPriority(
                    node.priorityKeyword ?? node.taskKeyword,
                    priority
                );
            }
        }

        const indexed = state.declarationIndex.lookupInScope(
            environment.scope,
            node.name.value
        );

        const accepted = indexed?.kind === SymbolKind.Task
            && indexed.name === node.name;

        const previous = resolveSymbolInCurrentScope(environment, node.name.value);
        let outerEnvironment = environment;

        if (accepted) {
            if (previous?.kind === SymbolKind.Task && previous.definition === node.name) {
                state.replaceSymbolBindings(previous, symbol);
                this.replaceScopeSymbol(environment.scope, previous, symbol);
            } else if (previous) {
                state.reportDuplicateDeclaration(node.name, { kind: previous.kind, name: previous.name });
            }
            outerEnvironment = introduceSymbol(environment, symbol);
        }

        if (accepted) state.callCollector.body(node);
        const taskEnvironment = createEnvironment(
            taskScope,
            outerEnvironment
        );

        this.analyzeChildren(node, taskEnvironment, state);

        return outerEnvironment;
    }

    private analyzeProcedureDeclaration(
        node: ProcedureDeclarationNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        const scope = state.scopes.get(node);
        if (!scope) throw new Error(`PROC '${node.name.value}' has no semantic scope.`);
        let symbol = state.procedureSymbols.get(node);
        if (!symbol) throw new Error(`PROC '${node.name.value}' was not indexed.`);

        const accepted = state.declarationIndex.lookupInScope(
            environment.scope, node.name.value
        )?.name === node.name;

        // Parameter and result types resolve in the enclosing scope, before the
        // parameter names become visible in the procedure environment.
        const resultType = node.resultType
            ? state.typeResolver.resolveProcedureResultType(node.resultType, environment)
            : undefined;
        const parameterTypes = this.resolveFormalParameterTypes(node.parameters, environment, state);
        const signature: ProcedureType = {
            kind: SemanticTypeKind.Procedure,
            parameters: this.callableParameterSignature(node.parameters, parameterTypes),
            hasResult: node.returnsKeyword !== undefined,
            resultType,
            callingConvention: 'PEARL'
        };
        const { resultType: _oldResultType, ...procedureWithoutResult } = symbol;
        const resolved: ProcedureSymbol = {
            ...procedureWithoutResult,
            ...(resultType !== undefined ? { resultType } : {}),
            signature
        };
        state.replaceSymbolBindings(symbol, resolved);
        this.replaceScopeSymbol(environment.scope, symbol, resolved);
        symbol = resolved;
        state.procedureSymbols.set(node, resolved);
        state.bind(node.name, symbol);

        let outerEnvironment = environment;
        if (accepted) {
            const previous = resolveSymbolInCurrentScope(environment, node.name.value);
            if (previous?.kind === SymbolKind.Procedure && previous.definition === node.name) {
                // A preceding SPC (local or GLOBAL for a GLOBAL PROC) is not
                // a second declaration. Its signature must match the definition.
                if (previous.name !== node.name && previous.signature
                    && state.procedureSignaturesConflict(previous.signature, signature)) {
                    state.reportLocalProcedureSpecificationMismatch(node.name, previous.name);
                }
                state.replaceSymbolBindings(previous, symbol);
                // The indexed PROC symbol was already replaced with `resolved` above.
                // Do not add a second copy to scope.symbols for the SPC placeholder.
                const symbols = (environment.scope as MutableScope).symbols;
                const placeholderIndex = symbols.indexOf(previous);
                if (placeholderIndex >= 0) {
                    symbols.splice(placeholderIndex, 1);
                }
            } else if (previous) {
                state.reportDuplicateDeclaration(node.name, {
                    kind: previous.kind, name: previous.name
                });
            }
            outerEnvironment = introduceSymbol(environment, symbol);
        }

        if (accepted) state.callCollector.body(node);
        this.analyzeCallableBody(node, scope, outerEnvironment, parameterTypes, resultType, state);
        return outerEnvironment;
    }

    private resolveFormalParameterTypes(
        parameters: ProcedureDeclarationNode['parameters'],
        environment: Environment,
        state: SemanticAnalysisState
    ) {
        const parameterTypes = new Map(parameters.map(parameter => {
            let type = state.typeResolver.resolveProcedureParameterType(parameter.type, environment);
            if (type && parameter.dimension) {
                type = parameter.dimension.kind === AstKind.VirtualDimensionList
                    ? { kind: SemanticTypeKind.VirtualArray as const,
                        elementType: type, rank: (parameter.dimension as VirtualDimensionListNode).rank }
                    : state.resolveDimensionedType(type,
                        parameter.dimension as DimensionAttributeNode, environment);
            }
            return [parameter, type] as const;
        }));
        for (const parameter of parameters) {
            if (parameter.identKeyword) continue;
            const type = parameterTypes.get(parameter);
            const synchronizationType = type && containedSynchronizationType(type, state);
            if (!synchronizationType) continue;
            for (const name of parameter.identifiers?.identifiers ?? []) {
                state.reportLocalSynchronizationObject(name, synchronizationType, true);
            }
        }
        return parameterTypes;
    }

    private callableParameterSignature(
        parameters: ProcedureDeclarationNode['parameters'],
        parameterTypes: ReturnType<SemanticAnalyzer['resolveFormalParameterTypes']>
    ): ProcedureType['parameters'] {
        return parameters.flatMap(parameter =>
            Array.from({ length: parameter.identifiers?.identifiers.length ?? 1 }, () => ({
                type: parameterTypes.get(parameter),
                byIdentification: parameter.identKeyword !== undefined,
                assignmentProtected: parameter.invKeyword !== undefined
            }))
        );
    }

    private analyzeCallableBody(
        node: ProcedureDeclarationNode | OperatorDeclarationNode,
        scope: Scope,
        outerEnvironment: Environment,
        parameterTypes: ReturnType<SemanticAnalyzer['resolveFormalParameterTypes']>,
        resultType: SemanticType | undefined,
        state: SemanticAnalysisState
    ): void {
        let procedureEnvironment = createEnvironment(scope, outerEnvironment);
        for (const parameter of node.parameters) {
            const type = parameterTypes.get(parameter);
            for (const name of parameter.identifiers?.identifiers ?? []) {
                const indexed = state.declarationIndex.lookupInScope(scope, name.value);
                if (indexed?.name !== name) continue;
                const original = state.parameterSymbols.get(name);
                if (!original) continue;
                const { type: _oldType, ...parameterWithoutType } = original;
                const resolved: ParameterSymbol = {
                    ...parameterWithoutType,
                    ...(type !== undefined ? { type } : {})
                };
                state.parameterSymbols.set(name, resolved);
                // A failed early constant expression may already be bound to
                // this parameter. Keep its binding on the final typed symbol.
                if (state.earlyDeclarations.size !== 0) {
                    state.replaceSymbolBindings(original, resolved);
                }
                this.replaceScopeSymbol(scope, original, resolved);
                state.bind(name, resolved);
                procedureEnvironment = introduceSymbol(procedureEnvironment, resolved);
            }
        }
        state.procedureReturnTypeStack.push(resultType);
        try {
            let current: Environment | undefined = procedureEnvironment;
            for (const child of node.body) {
                current = this.analyzeNode(child, current, state);
            }
        } finally {
            state.procedureReturnTypeStack.pop();
        }
    }

    /**
     * RTOS-UH assignment context: without CONT a REF destination receives an
     * address/reference; with CONT the referenced value is assigned. Both
     * cases share the transfer checks used by parameter and RETURN semantics.
     */
    private analyzeSemaSetStatement(
        node: SemaSetStatementNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): void {
        if (node.value) {
            const type = state.expressionTypeResolver.resolve(node.value, environment);
            const actual = type && state.resolveUnderlyingType(type);
            if (actual && actual.kind !== SemanticTypeKind.Reference
                && actual.kind !== SemanticTypeKind.VoidReference
                && (actual.kind !== SemanticTypeKind.Fixed || (actual.precision ?? 15) !== 15)
                && node.keyword.location) {
                state.diagnostics.push({
                    code: SemanticDiagnosticCode.InvalidSemaSetValue,
                    severity: SemanticDiagnosticSeverity.Error,
                    location: node.keyword.location,
                    message: 'SEMASET requires a FIXED(15) expression.'
                });
            }
        }
        if (node.sema) {
            const type = state.expressionTypeResolver.resolve(node.sema, environment);
            const underlying = type && state.resolveUnderlyingType(type);
            const actual = underlying?.kind === SemanticTypeKind.Reference
                ? state.resolveUnderlyingType(underlying.target) : underlying;
            if (actual && actual.kind !== SemanticTypeKind.Sema) {
                const source = node.sema.segments[node.sema.segments.length - 1]?.identifier;
                if (source?.location) state.diagnostics.push({
                    code: SemanticDiagnosticCode.InvalidSynchronizationOperand,
                    severity: SemanticDiagnosticSeverity.Error,
                    location: source.location,
                    message: 'SEMASET requires a SEMA operand.'
                });
            }
        }
    }

    private analyzeSynchronizationStatement(
        node: SynchronizationStatementNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): void {
        const expected = node.keyword.value === 'REQUEST' || node.keyword.value === 'RELEASE'
            ? SemanticTypeKind.Sema : SemanticTypeKind.Bolt;
        for (const operand of node.operands) {
            const type = state.expressionTypeResolver.resolve(operand, environment);
            if (!type) continue; // Independent resolution diagnostics are authoritative.
            const underlying = state.resolveUnderlyingType(type);
            // Access through a reference is permitted; other access paths are
            // resolved by the shared expression type resolver.
            const actual = underlying?.kind === SemanticTypeKind.Reference
                ? state.resolveUnderlyingType(underlying.target) : underlying;
            if (!actual) continue;
            if (actual.kind !== expected) {
                const source = operand.segments[operand.segments.length - 1]?.identifier;
                if (source?.location) {
                    state.diagnostics.push({
                        code: SemanticDiagnosticCode.InvalidSynchronizationOperand,
                        severity: SemanticDiagnosticSeverity.Error,
                        location: source.location,
                        message: `${node.keyword.value} requires a ${expected === SemanticTypeKind.Sema ? 'SEMA' : 'BOLT'} operand.`
                    });
                }
            }
        }
    }

    private analyzeAssignment(
        node: AssignmentNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): void {
        const targetType = state.expressionTypeResolver.resolve(node.target, environment);
        const expressionType = node.expression
            ? state.expressionTypeResolver.resolve(node.expression, environment)
            : undefined;

        // Always resolve the entire RHS even after a target error, for hover,
        // bindings and independent operand diagnostics.
        if (!targetType) return;
        const object = classifyObjectExpressionInfo(node.target, environment,
            type => state.resolveUnderlyingType(type));
        const source = node.target.segments[node.target.segments.length - 1]?.identifier;
        if (!source) return;
        if (object.category === 'value') {
            state.reportInvalidAssignmentTarget(source);
            return;
        }
        if (object.category !== 'object') return;

        const declaredTarget = resolveReferenceTransferType(targetType,
            type => state.resolveUnderlyingType(type));
        if (!declaredTarget) return;

        let target: SemanticType = declaredTarget;
        if (node.contOperator) {
            if (declaredTarget.kind !== SemanticTypeKind.Reference
                && declaredTarget.kind !== SemanticTypeKind.VoidReference) {
                state.reportInvalidContAssignmentTarget(node.contOperator);
                return;
            }
            // CONT changes the assignment destination: the pointer's own
            // INV flag is irrelevant, but REF INV protects the target.
            if (declaredTarget.targetInvariant) {
                state.reportAssignmentToInvariant(source);
                return;
            }
            if (declaredTarget.kind === SemanticTypeKind.VoidReference) {
                // An untyped referenced object has no known value-transfer type.
                return;
            }
            const referenced = state.resolveUnderlyingType(declaredTarget.target);
            if (!referenced) return;
            target = referenced;
        } else if (object.assignmentProtected === true) {
            state.reportAssignmentToInvariant(source);
            return;
        }
        if (!node.contOperator && object.assignmentProtected === undefined) return;

        // RTOS-UH permits total array assignments. Compatibility is checked
        // below without erasing element types, ranks or known bounds.

        // NIL is typeless and can only be assigned in a reference context.
        // Parentheses around NIL don't change that contextual rule.
        let right: ExpressionNode | undefined = node.expression;
        while (right?.kind === AstKind.ParenthesizedExpression) {
            right = (right as ParenthesizedExpressionNode).expression;
        }
        if (right?.kind === AstKind.LiteralExpression
            && (right as LiteralExpressionNode).literal.value === 'NIL') {
            if (!isNilAssignableTo(target)) {
                state.reportInvalidNilAssignment((right as LiteralExpressionNode).literal);
            }
            return;
        }

        if (!node.expression) return;
        const address = target.kind === SemanticTypeKind.Reference
            && target.target.kind === SemanticTypeKind.Procedure
            ? procedureAddressType(node.expression, environment) : undefined;
        if (address) state.recordProcedureAddress(node.expression);
        const actualType = address ?? expressionType;
        if (!actualType) return;
        const actual = resolveReferenceTransferType(actualType,
            type => state.resolveUnderlyingType(type));
        if (!actual) return;
        const rightSource = expressionSource(node.expression) ?? node.operator;
        if (target.kind === SemanticTypeKind.Reference
            || target.kind === SemanticTypeKind.VoidReference) {
            const actualObject = classifyReferenceTransferSourceInfo(node.expression, environment,
                type => state.resolveUnderlyingType(type));
            const transfer = checkReferenceTransfer(target, actual, actualObject);
            if (transfer === 'structure-protection-loss') {
                state.reportReferenceComponentProtectionLoss(rightSource);
            } else if (transfer === 'protected-reference-variable') {
                state.reportProtectedReferenceVariableTransfer(rightSource);
            } else if (transfer === 'incompatible') {
                state.reportInvalidAssignmentValueType(rightSource, targetType, actualType);
            }
            return;
        }
        const compatibility = isAssignmentValueCompatible(target, actual);
        if (compatibility === false) {
            // CONT changes the effective target from REF T to T.
            state.reportInvalidAssignmentValueType(
                rightSource, node.contOperator ? target : targetType, actualType
            );
        } else if (compatibility === true) {
            const truncation = characterTruncationForValueTransfer(target, actual);
            if (truncation) state.reportCharacterTruncation(rightSource,
                truncation.targetLength, truncation.sourceLength, { kind: 'assignment' });
        }
    }

    private analyzeReturnStatement(
        node: ReturnStatementNode,
        environment: Environment,
        resultType: SemanticType | undefined,
        state: SemanticAnalysisState
    ): void {
        if (!node.expression) return;
        // NIL has no standalone SemanticType: its validity depends on the
        // destination type. Keep it as a literal in the syntax tree and check
        // compatibility with the declared RETURNS type, as for REF INIT(NIL).
        // Extra parentheses must not affect this contextual rule.
        let returnValue: ExpressionNode | undefined = node.expression;
        while (returnValue?.kind === AstKind.ParenthesizedExpression) {
            returnValue = (returnValue as ParenthesizedExpressionNode).expression;
        }
        if (returnValue?.kind === AstKind.LiteralExpression
            && (returnValue as LiteralExpressionNode).literal.value === 'NIL') {
            const target = resultType && state.resolveUnderlyingType(resultType);
            if (target && !isNilAssignableTo(target)) {
                state.reportInvalidReturnType((returnValue as LiteralExpressionNode).literal, target, 'NIL');
            }
            return;
        }
        const expressionType = state.expressionTypeResolver.resolve(node.expression, environment);
        // Errors already reported in an operand must not cause a second return error.
        if (!resultType || !expressionType) return;
        // Resolve aliases only at the REF boundary; preserve named component
        // types and do not flatten recursive structures in the semantic model.
        const target = resolveReferenceTransferType(resultType,
            type => state.resolveUnderlyingType(type));
        const source = resolveReferenceTransferType(expressionType,
            type => state.resolveUnderlyingType(type));
        if (!target || !source) return;
        if (target.kind === SemanticTypeKind.Reference
            || target.kind === SemanticTypeKind.VoidReference) {
            // A REF return transfers a reference value or the address of a
            // suitable object. There is NO implicit dereference here.
            // Character literal storage is protected; the legacy parameter
            // exception is intentionally not used for a return.
            const object = classifyReferenceTransferSourceInfo(node.expression, environment,
                type => state.resolveUnderlyingType(type));
            const transfer = checkReferenceTransfer(target, source, object);
            const anchor = expressionSource(node.expression) ?? node.keyword;
            if (transfer === 'structure-protection-loss') {
                state.reportReferenceComponentProtectionLoss(anchor);
            } else if (transfer === 'protected-reference-variable') {
                state.reportProtectedReferenceVariableTransfer(anchor);
            } else if (transfer === 'incompatible') {
                state.reportInvalidReturnType(anchor, resultType, expressionType);
            }
            return;
        }
        // P11: an operator cannot return a separately declared STRUCT as
        // its named STRUCT result merely because the layouts coincide.
        // Do not generalize this isolated observation to ordinary PROC RETURN.
        const structureMatch = enclosingCallableBody(node)?.kind === AstKind.OperatorDeclaration
            ? matchOperatorStructureOperand(target, source) : undefined;
        const compatibility = structureMatch ?? isValueTransferCompatible(target, source);
        if (compatibility === false) {
            state.reportInvalidReturnType(node.keyword, resultType, expressionType);
        } else if (compatibility === true) {
            const truncation = characterTruncationForValueTransfer(target, source);
            if (truncation) state.reportCharacterTruncation(
                expressionSource(node.expression) ?? node.keyword,
                truncation.targetLength, truncation.sourceLength, { kind: 'return' });
        }
    }

    private analyzeCallStatement(
        node: CallStatementNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        // CALL actuals are syntactic expressions, even while IDENT/value
        // compatibility is still deferred to the shared parameter checker.
        // This also supplies identifier bindings and types for hover/navigation.
        const actualParameters = node.actualParameters?.parameters ?? [];
        const actualExpressions = actualParameters.map(parameter => parameter.expression);
        const actualTypes = actualExpressions.map(expression => {
            if (!expression) return undefined;
            // Full CALL argument checks, especially IDENT, are still pending.
            // In particular, do not newly reject unresolved external device
            // designators (e.g. A1 in ASSIGN(A1, ...)) while migrating the AST.
            // Bind and document all names that are already known to semantics.
            if (expression instanceof NameExpressionNode) {
                const first = expression.segments[0]?.identifier;
                if (first && !resolveSymbol(environment, first.value) && !lookupBuiltin(first.value)) {
                    return undefined;
                }
            }
            return state.expressionTypeResolver.resolve(expression, environment);
        });
        if (!node.target) return environment;
        const symbol = resolveSymbol(environment, node.target.value);
        const site = node.target;
        if (!symbol) {
            const builtin = lookupBuiltin(node.target.value);
            if (builtin) {
                state.builtinBindings.set(node.target, builtin);
                let validation: CallValidation = 'unchecked';
                if (builtin.category !== 'procedure') {
                    validation = 'notAccepted';
                    state.reportInvalidCallTarget(node.target);
                } else if (!builtin.signatures.some(signature =>
                    acceptsBuiltinArity(signature, node.argumentsList?.length ?? 0))) {
                    validation = 'notAccepted';
                    state.reportInvalidBuiltinCallArity(
                        node.target, builtinExpectedArity(builtin), node.argumentsList?.length ?? 0
                    );
                } else if (actualTypes.every(type => type !== undefined)) {
                    // TYPE aliases must be treated like their underlying types
                    // in CALL built-ins just as in expression built-ins.
                    const resolvedActuals = (actualTypes as SemanticType[]).map(type =>
                        resolveReferenceTransferType(type,
                            candidate => state.resolveUnderlyingType(candidate)) ?? type);
                    const match = matchBuiltinSignature(builtin, resolvedActuals);
                    if (!match) {
                        validation = 'notAccepted';
                        state.reportInvalidBuiltinArgumentType(node.target, builtin.name);
                    } else {
                        validation = validateBuiltinIdentificationParameters(node.target,
                            match.signature, actualExpressions, environment, state) ? 'accepted' : 'notAccepted';
                    }
                }
                state.recordCall(node, site, 'statement', { kind: 'builtin', name: builtin.name }, validation);
                return environment;
            }
            // The statement is syntactically a CALL, even when its target is
            // unknown. Report this at the semantic lookup site rather than
            // manufacturing a binding or a diagnostic in the reference index.
            state.reportUnknownIdentifier(node.target);
            state.recordCall(node, site, 'statement', { kind: 'unresolved', reason: 'unknown' }, 'notAccepted');
            return environment;
        }
        state.bind(node.target, symbol);
        let signature: ProcedureType | undefined;
        if (symbol.kind === SymbolKind.Procedure) {
            signature = symbol.signature;
        } else if (symbol.kind === SymbolKind.DataObject) {
            // TYPE aliases retain their identity on the symbol. Unwrap only
            // for the question whether the referenced object is callable.
            // Both the reference itself and its target may be named types.
            const type = state.resolveUnderlyingType(symbol.type);
            if (!type) {
                state.recordCall(node, site, 'statement', { kind: 'unresolved', reason: 'unknown' }, 'unchecked');
                return environment;
            } // already invalid/unresolved TYPE
            if (type.kind === SemanticTypeKind.Reference) {
                const target = state.resolveUnderlyingType(type.target);
                if (!target) {
                    state.recordCall(node, site, 'statement', { kind: 'unresolved', reason: 'unknown' }, 'unchecked');
                    return environment;
                }
                if (target.kind === SemanticTypeKind.Procedure) signature = target;
            }
            if (!signature) {
                state.reportInvalidCallTarget(node.target);
                state.recordCall(node, site, 'statement', { kind: 'unresolved', reason: 'not-callable' }, 'notAccepted');
                return environment;
            }
        } else {
            state.reportInvalidCallTarget(node.target);
            state.recordCall(node, site, 'statement', { kind: 'unresolved', reason: 'not-callable' }, 'notAccepted');
            return environment;
        }
        const actualCount = node.argumentsList?.length ?? 0;
        let validation: CallValidation = 'unchecked';
        if (signature && signature.parameters.length !== actualCount) {
            state.reportInvalidCallArity(node.target, signature.parameters.length, actualCount);
            validation = 'notAccepted';
        } else if (signature) {
            validation = validateProcedureActualParameters(node.target, signature,
                actualExpressions, actualTypes, environment, state) ? 'accepted' : 'notAccepted';
        }
        state.recordCall(node, site, 'statement', state.boundCallTarget(site), validation);
        return environment;
    }

    private analyzeRepetition(
        node: RepetitionNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        const scope = state.scopes.get(node);
        if (!scope) {
            throw new Error('REPEAT statement has no semantic scope.');
        }

        const innerEnvironment = createEnvironment(scope, environment);
        const symbol = state.loopControlSymbols.get(node);
        const identifier = node.forClause?.variable;
        const accepted = symbol && identifier
            && !state.rejectedLoopControlVariables.has(identifier);

        if (accepted) {
            state.bind(identifier, symbol);
        }

        const bodyEnvironment = accepted
            ? introduceSymbol(innerEnvironment, symbol)
            : innerEnvironment;

        // FROM, BY and TO are evaluated in the enclosing environment, before
        // the implicit FOR variable becomes visible. WHILE and the body use
        // bodyEnvironment. Do not introduce the variable into these clauses.
        if (node.forClause) this.analyzeNode(node.forClause, environment, state);
        for (const clause of [node.fromClause, node.byClause, node.toClause]) {
            if (!clause) continue;
            this.analyzeRepetitionFixedExpression(clause, environment, state);
            this.analyzeNode(clause, environment, state);
        }
        if (node.whileClause) {
            if (node.whileClause.expression) {
                this.analyzeBitCondition(
                    node.whileClause.expression,
                    node.whileClause.expressionTokens[0] ?? node.whileClause.keyword,
                    'WHILE', bodyEnvironment, state
                );
            }
            this.analyzeNode(node.whileClause, bodyEnvironment, state);
        }

        let current: Environment | undefined = bodyEnvironment;
        for (const child of node.body) {
            current = this.analyzeNode(child, current, state);
        }

        // Declarations from a repetition must never escape to the enclosing scope.
        return environment;
    }

    private analyzeChildren(
        node: AstNode,
        environment: Environment | undefined,
        state: SemanticAnalysisState
    ): Environment | undefined {
        let current = environment;

        for (const child of node.getChildren()) {
            current = this.analyzeNode(child, current, state);
        }

        return current;
    }

    private analyzeSpcDeclaration(
        node: SpcDeclarationNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        let current = environment;

        for (const sentence of node.specifications) {
            current = this.analyzeSpcDeclarationSentence(sentence, current, state);
        }

        return current;
    }

    private analyzeSpcDeclarationSentence(
        node: SpcDeclarationSentenceNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (!node.attribute) {
            return environment;
        }

        switch (node.attribute.kind) {
            case AstKind.SpcProcedureAttribute:
                return this.analyzeProcedureSpecification(
                    node, node.attribute as SpcProcedureAttributeNode, environment, state
                );

            case AstKind.SpcTaskAttribute:
                return this.analyzeTaskSpecification(
                    node, node.attribute as SpcTaskAttributeNode, environment, state
                );

            case AstKind.SpcProblemDataAttribute:
                return this.analyzeProblemDataSpecification(
                    node,
                    node.attribute as SpcProblemDataAttributeNode,
                    environment,
                    state
                );

            case AstKind.SpcSemaAttribute:
                return this.analyzeSynchronizationSpecification(
                    node,
                    node.attribute as SpcSemaAttributeNode,
                    { kind: SemanticTypeKind.Sema },
                    'SEMA',
                    environment,
                    state
                );

            case AstKind.SpcBoltAttribute:
                return this.analyzeSynchronizationSpecification(
                    node,
                    node.attribute as SpcBoltAttributeNode,
                    { kind: SemanticTypeKind.Bolt },
                    'BOLT',
                    environment,
                    state
                );

            case AstKind.SpcDationAttribute:
                return this.analyzeDationSpecification(
                    node,
                    node.attribute as SpcDationAttributeNode,
                    environment,
                    state
                );

            case AstKind.SpcInterruptAttribute:
                return this.analyzeInterruptSpecification(
                    node,
                    node.attribute as SpcInterruptAttributeNode,
                    environment,
                    state
                );

            default:
                return environment;
        }
    }

    private analyzeProcedureSpecification(
        node: SpcDeclarationSentenceNode,
        attribute: SpcProcedureAttributeNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (environment.scope.kind !== ScopeKind.Module) {
            state.reportInvalidDeclarationScope(attribute.signature.keyword, 'PROC/ENTRY');
        }
        const signature = state.typeResolver.resolveProcedureSignature(attribute.signature, environment);
        let current = environment;
        for (const identifier of node.identifiers.identifiers) {
            const previous = resolveSymbolInCurrentScope(current, identifier.value);
            const indexed = state.declarationIndex.lookupInScope(environment.scope, identifier.value);
            const localSpecification = !attribute.global;
            // An SPC with GLOBAL can also precede a GLOBAL PROC defined in this
            // very module (confirmed by RTOS-UH compiler probe C08). The index
            // contains definitions from the entire module, not SPC placeholders.
            // A GLOBAL SPC without such a definition remains an external symbol.
            const indexedProcedure = indexed?.kind === SymbolKind.Procedure
                ? [...state.procedureSymbols.values()].find(symbol => symbol.name === indexed.name)
                : undefined;
            const forwardDefinition = indexedProcedure &&
                (localSpecification || indexedProcedure.global !== undefined)
                    ? indexedProcedure.name : undefined;

            if (previous || (indexed && !forwardDefinition)) {
                state.reportDuplicateDeclaration(identifier, previous
                    ? { kind: previous.kind, name: previous.name } : indexed!);
                continue;
            }

            if (localSpecification && !forwardDefinition) {
                state.reportMissingLocalDefinition(identifier, 'PROC');
            }

            // Record a same-module SPC/PROC relation, including GLOBAL/GLOBAL.
            // The relation must survive a later signature mismatch.
            if (forwardDefinition) {
                state.linkLocalSpecification('PROC', identifier, forwardDefinition);
            }

            const symbol: ProcedureSymbol = {
                kind: SymbolKind.Procedure,
                name: identifier,
                definition: forwardDefinition ?? identifier,
                global: globalSymbolAttribute(attribute.global),
                ...(signature.resultType !== undefined ? { resultType: signature.resultType } : {}),
                signature
            };
            state.bind(identifier, symbol);
            state.callCollector.interface(identifier);
            (environment.scope as MutableScope).symbols.push(symbol);
            current = introduceSymbol(current, symbol);
        }
        return current;
    }

    private analyzeTaskSpecification(
        node: SpcDeclarationSentenceNode,
        attribute: SpcTaskAttributeNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (environment.scope.kind !== ScopeKind.Module) {
            state.reportInvalidDeclarationScope(attribute.keyword, "TASK");
        }

        let current = environment;
        for (const identifier of node.identifiers.identifiers) {
            const existing = resolveSymbolInCurrentScope(current, identifier.value);
            if (existing) {
                state.reportDuplicateDeclaration(identifier, { kind: existing.kind, name: existing.name });
                continue;
            }

            const indexed = state.declarationIndex.lookupInScope(environment.scope, identifier.value);
            if (indexed && indexed.kind !== SymbolKind.Task) {
                state.reportDuplicateDeclaration(identifier, indexed);
                continue;
            }

            if (!indexed && !attribute.global) {
                state.reportMissingLocalDefinition(identifier, 'TASK');
            }

            // For TASK, retain the same-module relation. An explicit GLOBAL
            // specification is paired only with a GLOBAL definition; a GLOBAL
            // SPC without a definition is external, as before.
            let definition = identifier;
            if (indexed?.kind === SymbolKind.Task) {
                const indexedTask = [...state.taskSymbols.values()]
                    .find(symbol => symbol.name === indexed.name);
                if (indexedTask && (!attribute.global || indexedTask.global !== undefined)) {
                    definition = indexed.name;
                    state.linkLocalSpecification('TASK', identifier, definition);
                }
            }
            const symbol: TaskSymbol = {
                kind: SymbolKind.Task,
                name: identifier,
                definition,
                global: globalSymbolAttribute(attribute.global)
            };

            state.bind(identifier, symbol);
            (environment.scope as MutableScope).symbols.push(symbol);
            current = introduceSymbol(current, symbol);
        }

        return current;
    }

    private analyzeProblemDataSpecification(
        node: SpcDeclarationSentenceNode,
        attribute: SpcProblemDataAttributeNode,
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

        if (node.virtualDimensions) {
            type = state.resolveVirtualDimensionedType(type, node.virtualDimensions);
        }

        if (attribute.global && environment.scope.kind !== ScopeKind.Module) {
            state.reportGlobalDeclarationOutsideModule(attribute.global.keyword);
        }

        // SPC ... INV SEMA/BOLT is grammatically accepted by the general data
        // attribute parser, but cannot represent a usable synchronization object.
        if (attribute.inv) {
            const synchronizationType = containedSynchronizationType(type, state);
            if (synchronizationType) {
                state.reportInvalidInvariantSynchronizationObject(attribute.inv, synchronizationType);
            }
        }

        return this.introduceSpecifiedDataObjects(
            node.identifiers,
            type,
            attribute.inv !== undefined,
            globalSymbolAttribute(attribute.global),
            true,
            environment,
            state
        );
    }

    private analyzeSynchronizationSpecification(
        node: SpcDeclarationSentenceNode,
        attribute: SpcSemaAttributeNode | SpcBoltAttributeNode,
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

        if (node.virtualDimensions) {
            type = state.resolveVirtualDimensionedType(type, node.virtualDimensions);
        }

        return this.introduceSpecifiedDataObjects(
            node.identifiers,
            type,
            false,
            globalSymbolAttribute(attribute.global),
            false,
            environment,
            state
        );
    }

    private analyzeDationSpecification(
        node: SpcDeclarationSentenceNode,
        attribute: SpcDationAttributeNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (environment.scope.kind !== ScopeKind.Module) {
            state.reportInvalidDeclarationScope(attribute.keyword, 'DATION');
        }

        if (!attribute.direction || !attribute.dationClass) {
            return environment;
        }

        const direction = dationDirectionFromValue(attribute.direction.value);
        const dationClass = dationClassFromValue(attribute.dationClass.value);

        if (!direction || !dationClass) {
            return environment;
        }

        return this.introduceSpecifiedSystemObjects(
            node.identifiers,
            { kind: SemanticTypeKind.Dation, direction, dationClass },
            globalSymbolAttribute(attribute.global),
            'DATION',
            environment,
            state
        );
    }

    private analyzeInterruptSpecification(
        node: SpcDeclarationSentenceNode,
        attribute: SpcInterruptAttributeNode,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        if (environment.scope.kind !== ScopeKind.Module) {
            state.reportInvalidDeclarationScope(attribute.keyword, 'INTERRUPT');
        }

        return this.introduceSpecifiedSystemObjects(
            node.identifiers,
            { kind: SemanticTypeKind.Interrupt },
            globalSymbolAttribute(attribute.global),
            'INTERRUPT',
            environment,
            state
        );
    }

    private introduceSpecifiedDataObjects(
        identifiers: OneIdentifierOrListNode,
        type: SemanticType,
        assignmentProtected: boolean,
        global: GlobalSymbolAttribute | undefined,
        requireGlobal: boolean,
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        let current = environment;

        for (const identifier of identifiers.identifiers) {
            const existing = resolveSymbolInCurrentScope(current, identifier.value);

            if (existing) {
                state.reportDuplicateDeclaration(identifier, { kind: existing.kind, name: existing.name });
                continue;
            }

            if (requireGlobal && global === undefined) {
                state.reportDataSpecificationRequiresGlobal(identifier);
                continue;
            }

            if (requireGlobal) {
                const symbol: DataObjectSymbol = {
                    kind: SymbolKind.DataObject,
                    name: identifier,
                    definition: identifier,
                    type,
                    assignmentProtected,
                    global,
                    declarationScope: environment.scope.kind
                };

                state.bind(identifier, symbol);
                (environment.scope as MutableScope).symbols.push(symbol);
                current = introduceSymbol(current, symbol);
                continue;
            }

            const indexed = state.declarationIndex.lookupInScope(environment.scope, identifier.value);
            const localSpecification = global === undefined;

            if (indexed?.kind === SymbolKind.Type || (!localSpecification && indexed?.kind === SymbolKind.DataObject)) {
                state.reportDuplicateDeclaration(identifier, indexed);
                continue;
            }

            if (localSpecification && (!indexed || indexed.kind !== SymbolKind.DataObject)) {
                state.reportMissingDeclarationForSpecification(identifier);
            }

            const symbol: DataObjectSymbol = {
                kind: SymbolKind.DataObject,
                name: identifier,
                definition: identifier,
                type,
                assignmentProtected,
                global,
                declarationScope: environment.scope.kind
            };

            state.bind(identifier, symbol);
            (environment.scope as MutableScope).symbols.push(symbol);

            current = introduceSymbol(current, symbol);
        }

        return current;
    }

    private introduceSpecifiedSystemObjects(
        identifiers: OneIdentifierOrListNode,
        type: SemanticType,
        global: GlobalSymbolAttribute | undefined,
        typeName: 'DATION' | 'INTERRUPT',
        environment: Environment,
        state: SemanticAnalysisState
    ): Environment {
        let current = environment;

        for (const identifier of identifiers.identifiers) {
            const existing = resolveSymbolInCurrentScope(current, identifier.value);
            if (existing) {
                state.reportDuplicateDeclaration(identifier, { kind: existing.kind, name: existing.name });
                continue;
            }

            const indexed = state.declarationIndex.lookupInScope(environment.scope, identifier.value);
            if (indexed) {
                state.reportDuplicateDeclaration(identifier, indexed);
                continue;
            }

            const systemDeclaration = state.systemObjectIndex.lookupInScope(environment.scope, identifier.value);
            if (systemDeclaration) {
                if (!this.systemSpecificationMatchesDeclaration(type, systemDeclaration.type)) {
                    state.reportSystemSpecificationMismatch(identifier, systemDeclaration);
                }
            } else if (!global) {
                state.reportMissingSystemDeclarationForSpecification(identifier, typeName);
            }

            const symbol: DataObjectSymbol = {
                kind: SymbolKind.DataObject,
                name: identifier,
                definition: systemDeclaration?.name ?? identifier,
                type,
                assignmentProtected: false,
                global: systemDeclaration ? (global ?? { kind: 'global' }) : global,
                declarationScope: environment.scope.kind,
                ...(typeName === 'DATION' ? { systemDationSpecification: true } : {})
            };

            state.bind(identifier, symbol);
            if (systemDeclaration) {
                state.bind(systemDeclaration.name, symbol);
            }

            (environment.scope as MutableScope).symbols.push(symbol);
            current = introduceSymbol(current, symbol);
        }

        return current;
    }

    private systemSpecificationMatchesDeclaration(
        specification: SemanticType,
        declaration: SemanticType
    ): boolean {
        if (specification.kind !== declaration.kind) {
            return false;
        }

        if (specification.kind === SemanticTypeKind.Interrupt) {
            return true;
        }

        if (specification.kind !== SemanticTypeKind.Dation || declaration.kind !== SemanticTypeKind.Dation) {
            return false;
        }

        const directionMatches = declaration.direction === 'INOUT' || declaration.direction === specification.direction;
        return directionMatches && declaration.dationClass === specification.dationClass;
    }

    private replaceScopeSymbol(scope: Scope, previous: SemanticSymbol, replacement: SemanticSymbol): void {
        const symbols = (scope as MutableScope).symbols;
        const index = symbols.indexOf(previous);

        if (index >= 0) {
            symbols[index] = replacement;
        } else {
            symbols.push(replacement);
        }
    }

}

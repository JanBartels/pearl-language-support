// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstNode } from '../ast/astNode';
import { CompilerConstantExpressionNode } from '../ast/preproc/compilerConstantExpressionNode';
import type { ExpressionNode } from '../ast/problem/expressions/expressionNode';
import { InitElementNode } from '../ast/problem/declarations/initElementNode';
import { NameExpressionNode } from '../ast/problem/expressions/nameExpressionNode';
import { NameArgumentListNode } from '../ast/problem/expressions/nameArgumentListNode';
import { NameSegmentNode } from '../ast/problem/expressions/nameSegmentNode';
import { DyadicExpressionNode } from '../ast/problem/expressions/dyadicExpressionNode';
import { MonadicExpressionNode } from '../ast/problem/expressions/monadicExpressionNode';
import { ParenthesizedExpressionNode } from '../ast/problem/expressions/parenthesizedExpressionNode';
import { AssignmentNode } from '../ast/problem/statements/assignmentNode';
import { ActualParameterNode } from '../ast/problem/statements/actualParameterNode';
import { ActualParameterListNode } from '../ast/problem/statements/actualParameterListNode';
import { CallStatementNode } from '../ast/problem/statements/callStatementNode';
import { BasicTransferStatementNode } from '../ast/problem/statements/basicTransferStatementNode';
import { BinaryTransferStatementNode } from '../ast/problem/statements/binaryTransferStatementNode';
import { BinaryTransferSFormatNode } from '../ast/problem/statements/binaryTransferSFormatNode';
import { FormattedIoStatementNode } from '../ast/problem/statements/formattedIoStatementNode';
import { FormatItemNode } from '../ast/problem/statements/formatItemNode';
import { IoSegmentNode } from '../ast/problem/statements/ioSegmentNode';
import { ReturnStatementNode } from '../ast/problem/statements/returnStatementNode';
import { ProcedureDeclarationNode } from '../ast/problem/declarations/procedureDeclarationNode';
import type { SourceValue } from '../core/sourceValue';
import type { BuiltinDefinition } from './builtins/builtinSignature';
import type { SemanticContext } from './semanticContext';
import { SemanticTypeKind, type ProcedureParameterType, type ProcedureType, type SemanticType } from './semanticType';
import type { SemanticSymbol } from './symbol';
import { SymbolKind } from './symbolKind';
import { SymbolReferenceKind } from './symbolReference';
import type { SymbolReferenceResolution } from './symbolReferenceResolution';
import { SymbolAccessKind } from './symbolUsageIndex';
import { classifyBoundNameExpressionInfo } from './expressionObject';

/**
 * Classifies already RESOLVED references from their existing AST context.
 * No lexical name lookup, token inspection, control-flow analysis or LSP
 * knowledge belongs here. Ambiguous indirect accesses suppress the more
 * specific read-only/write-only warnings via Address/Unknown.
 */
export class SymbolAccessClassifier {
    constructor(private readonly semantic: SemanticContext) {}

    classify(resolution: Extract<SymbolReferenceResolution, { kind: 'bound' }>): SymbolAccessKind {
        const { reference, symbol } = resolution;
        switch (reference.kind) {
            case SymbolReferenceKind.Read:
                if (this.isCompilerConstantExpression(reference.node)) {
                    return SymbolAccessKind.CompilerConstantValue;
                }
                // fall through to ordinary expression access
            case SymbolReferenceKind.Write:
                if (reference.node instanceof NameSegmentNode) {
                    return this.classifyName(reference.node, symbol);
                }
                return reference.kind === SymbolReferenceKind.Write
                    ? SymbolAccessKind.Write : SymbolAccessKind.Read;
            case SymbolReferenceKind.Initialization:
                // INIT(identifier) can denote a constant value or a REF
                // target. Inspect the RESOLVED initializer kind, not the
                // spelling of the declared type or of the identifier.
                if (this.referenceInitializer(reference.node)) return SymbolAccessKind.Address;
                return symbol.kind === SymbolKind.DataObject
                    && this.semantic.namedConstantValues.has(symbol)
                    ? SymbolAccessKind.Read : SymbolAccessKind.Unknown;
            case SymbolReferenceKind.CompilerCommentSwitch:
                return SymbolAccessKind.CompilerConstantValue;
            case SymbolReferenceKind.CompilerConstantExistence:
                return SymbolAccessKind.Existence;
            case SymbolReferenceKind.Call:
                return SymbolAccessKind.Read; // A callable REF reads the pointer value.
            case SymbolReferenceKind.Type:
            case SymbolReferenceKind.Format:
            case SymbolReferenceKind.JumpTarget:
            case SymbolReferenceKind.DationCreationSource:
            case SymbolReferenceKind.ShellEntryPoint:
            case SymbolReferenceKind.BlockEnd:
            case SymbolReferenceKind.RepetitionEnd:
                return SymbolAccessKind.Unknown;
        }
    }

    private isCompilerConstantExpression(node: AstNode): boolean {
        // Both #DEFINE and parsed #IF conditions have this syntax root.
        // The reference resolver has already established the binding; no
        // reevaluation or lookup in the current environment is appropriate.
        for (let ancestor: AstNode | undefined = node; ancestor; ancestor = ancestor.parent) {
            if (ancestor instanceof CompilerConstantExpressionNode) return true;
        }
        return false;
    }

    private referenceInitializer(node: AstNode): boolean {
        // Only the initialization resolver knows the type of the specific
        // flattened (possibly nested) aggregate component. Reuse its result.
        return node instanceof InitElementNode
            && node.value.kind === 'identifier'
            && this.semantic.referenceInitializerIdentifiers.has(node.value.identifier);
    }

    private classifyName(segment: NameSegmentNode, symbol: SemanticSymbol): SymbolAccessKind {
        const expression = segment.parent;
        if (!(expression instanceof NameExpressionNode)) return SymbolAccessKind.Unknown;
        // Closed parentheses do not change the selected storage object.
        const operand = this.outerExpression(expression);
        const context = operand.parent;

        // A selector beyond a REF boundary accesses a different storage
        // object. Even an address transfer or write through that boundary
        // consumes the stored pointer in the owning aggregate/reference.
        if (this.readsReferenceForSelection(expression, segment)) return SymbolAccessKind.Read;

        // The selected overload supplies the same transfer attributes as a
        // procedure. Never infer them from the operator spelling or from
        // rejected candidates. A consumed REF boundary above takes precedence.
        // The selected declaration may be known even when its transfer failed.
        // Such an attempt establishes a use, but not a successful access mode.
        if (context instanceof DyadicExpressionNode || context instanceof MonadicExpressionNode) {
            const call = this.semantic.calls.atSite(context.operator);
            if (call?.target.kind === 'static' && call.validation === 'notAccepted')
                return SymbolAccessKind.Unknown;
        }
        const operatorFormal = this.operatorFormal(operand);
        if (operatorFormal) {
            return this.formalAccess(operatorFormal, expression, symbol) ?? SymbolAccessKind.Read;
        }

        const metadata = this.metadataAccess(expression, symbol);
        if (metadata !== undefined) return metadata;

        if (context instanceof AssignmentNode && context.target === operand) {
            // CONT R := ... changes the referenced object, not the pointer R.
            return context.contOperator ? SymbolAccessKind.Read : SymbolAccessKind.Write;
        }

        if (context instanceof AssignmentNode && context.expression === operand) {
            return !context.contOperator && this.referenceTransfer(context.target, expression)
                ? SymbolAccessKind.Address : SymbolAccessKind.Read;
        }

        if (context instanceof BasicTransferStatementNode && context.objects.includes(operand)) {
            return context.keyword.value === 'TAKE' ? this.inputAccess(expression) : SymbolAccessKind.Read;
        }
        if (context instanceof BinaryTransferStatementNode && context.objects.includes(operand)) {
            return context.keyword.value === 'READ' ? this.inputAccess(expression) : SymbolAccessKind.Read;
        }
        if (context instanceof FormattedIoStatementNode) {
            if (context.objects.includes(operand)) {
                return this.formattedInput(context) ? this.inputAccess(expression) : SymbolAccessKind.Read;
            }
            if (context.target === operand && context.keyword.value === 'CONVERT') {
                return this.formattedInput(context) ? SymbolAccessKind.Read : this.inputAccess(expression);
            }
        }
        if (context instanceof IoSegmentNode && context.array === operand) {
            const enclosing = context.parent;
            if (enclosing instanceof FormattedIoStatementNode && enclosing.objects.includes(context)) {
                return this.formattedInput(enclosing) ? this.inputAccess(expression) : SymbolAccessKind.Read;
            }
            return SymbolAccessKind.Unknown;
        }
        if (context instanceof FormatItemNode && context.argumentsList.includes(operand)
            && context.keyword?.value === 'RST') {
            return SymbolAccessKind.Write;
        }
        if (context instanceof BinaryTransferSFormatNode && context.variable === operand) {
            // S(n) can consume a maximum size and return an actual length.
            return SymbolAccessKind.Unknown;
        }
        if (context instanceof ActualParameterNode && context.expression === operand) {
            return this.callParameter(context, expression, symbol);
        }
        if (context instanceof NameArgumentListNode && context.expressions.includes(operand)) {
            return this.expressionParameter(context, operand, expression, symbol);
        }
        if (context instanceof ReturnStatementNode && context.expression === operand) {
            return this.returnedReference(context, expression, symbol)
                ? SymbolAccessKind.Address : SymbolAccessKind.Read;
        }
        return SymbolAccessKind.Read;
    }

    private readsReferenceForSelection(expression: NameExpressionNode, segment: NameSegmentNode): boolean {
        // Only use successful name resolutions; do not infer a dereference
        // from the spelling or from an incomplete/invalid selector chain.
        if (!this.semantic.expressionTypes.has(expression)) return false;
        const first = expression.segments[0];
        if (!first || (expression.segments.length === 1 && !first.suffix)) return false;
        const root = this.semantic.bindings.get(first.identifier);
        if (!root) return false;
        const access = classifyBoundNameExpressionInfo(expression, root, type => this.underlying(type));
        const index = expression.segments.indexOf(segment);
        return index >= 0 && expression.segments.slice(index).some(owner =>
            access.dereferencedIdentifiers.includes(owner.identifier));
    }

    /** Classify only the direct object operand, never its entire subtree.
     * References, selectors and computations may require value evaluation. */
    private metadataAccess(expression: NameExpressionNode, symbol: SemanticSymbol): SymbolAccessKind | undefined {
        if (symbol.kind !== SymbolKind.DataObject && symbol.kind !== SymbolKind.Parameter
            && symbol.kind !== SymbolKind.Identification && symbol.kind !== SymbolKind.LoopControlVariable) return undefined;
        if (expression.segments.length !== 1 || expression.segments[0]!.suffix) return undefined;
        const type = this.semantic.expressionTypes.get(expression);
        const resolved = type && this.underlying(type);
        if (!resolved) return undefined;

        const operand = this.outerExpression(expression);
        const context = operand.parent;
        if (context instanceof DyadicExpressionNode && context.right === operand) {
            // FIT and bound operators are intrinsic in the existing grammar.
            // Require a resolved application, not just a plausible right type.
            if (!this.semantic.expressionTypes.has(context)) return undefined;
            if (context.operator.value === 'FIT' && (resolved.kind === SemanticTypeKind.Fixed
                || resolved.kind === SemanticTypeKind.Float)) return SymbolAccessKind.TypeInformation;
            if ((context.operator.value === 'LWB' || context.operator.value === 'UPB')
                && this.isArrayDimensionType(resolved)) return SymbolAccessKind.DimensionInformation;
            return undefined;
        }

        let operatorName: string;
        let application: AstNode;
        if (context instanceof MonadicExpressionNode && context.operand === operand) {
            operatorName = context.operator.value;
            application = context;
        } else if (context instanceof NameArgumentListNode && context.closeParenthesis
            && context.expressions.length === 1 && context.expressions[0] === operand) {
            const operator = context.parent;
            if (!(operator instanceof NameSegmentNode) || operator.suffix !== context
                || !this.semantic.monadicOperatorBindings.has(operator.identifier)
                || !(operator.parent instanceof NameExpressionNode)) return undefined;
            operatorName = operator.identifier.value;
            application = operator.parent;
        } else return undefined;

        if (operatorName === 'SIZEOF') {
            // Retain the deliberately conservative SIZEOF rule from package 01.
            switch (resolved.kind) {
                case SemanticTypeKind.Fixed:
                case SemanticTypeKind.Float:
                case SemanticTypeKind.Bit:
                case SemanticTypeKind.Character:
                case SemanticTypeKind.Clock:
                case SemanticTypeKind.Duration:
                case SemanticTypeKind.Array:
                case SemanticTypeKind.Struct:
                    return SymbolAccessKind.TypeInformation;
                default:
                    return undefined;
            }
        }
        if (!(application instanceof MonadicExpressionNode || application instanceof NameExpressionNode)
            || !this.semantic.expressionTypes.has(application)) return undefined;
        if ((operatorName === 'LWB' || operatorName === 'UPB') && this.isArrayDimensionType(resolved)) {
            return SymbolAccessKind.DimensionInformation;
        }
        if (operatorName === 'UPB' && resolved.kind === SemanticTypeKind.Character
            && resolved.length !== undefined) return SymbolAccessKind.DimensionInformation;
        return undefined;
    }

    private isArrayDimensionType(type: SemanticType): boolean {
        // A virtual field needs its runtime descriptor, not its stored elements.
        return type.kind === SemanticTypeKind.Array || type.kind === SemanticTypeKind.VirtualArray;
    }

    private outerExpression(expression: ExpressionNode): ExpressionNode {
        let operand = expression;
        while (operand.parent instanceof ParenthesizedExpressionNode
            && operand.parent.expression === operand && operand.parent.closeParenthesis) {
            operand = operand.parent;
        }
        return operand;
    }

    private selectedType(expression: ExpressionNode | undefined): SemanticType | undefined {
        const type = expression && this.semantic.expressionTypes.get(expression);
        return type && this.underlying(type);
    }

    private inputAccess(expression: NameExpressionNode): SymbolAccessKind {
        // TAKE/READ/GET and CONVERT TO transfer into the selected data
        // object. A typed REF operand supplies its address by value.
        return this.selectedType(expression)?.kind === SemanticTypeKind.Reference
            ? SymbolAccessKind.Read : SymbolAccessKind.Write;
    }

    private formattedInput(node: FormattedIoStatementNode): boolean {
        return node.keyword.value === 'GET'
            || (node.keyword.value === 'CONVERT' && node.directionKeyword?.value === 'FROM');
    }

    private callParameter(parameter: ActualParameterNode, expression: NameExpressionNode, symbol: SemanticSymbol): SymbolAccessKind {
        const list = parameter.parent;
        if (!(list instanceof ActualParameterListNode)) return SymbolAccessKind.Unknown;
        const call = list.parent;
        if (!(call instanceof CallStatementNode) || !call.target) return SymbolAccessKind.Unknown;
        const index = list.parameters.indexOf(parameter);
        const signature = this.procedureSignature(this.semantic.bindings.get(call.target));
        const formal = signature?.parameters[index];
        const access = this.formalAccess(formal, expression, symbol);
        if (access !== undefined) return access;
        if (!signature && this.builtinIdentifies(this.semantic.builtinBindings.get(call.target), index)) {
            return SymbolAccessKind.Address;
        }
        // An unresolved or invalid call does not justify a read/write warning.
        if (!signature && !this.semantic.builtinBindings.has(call.target)) return SymbolAccessKind.Unknown;
        return SymbolAccessKind.Read;
    }

    private expressionParameter(
        list: NameArgumentListNode, operand: ExpressionNode, expression: NameExpressionNode, symbol: SemanticSymbol
    ): SymbolAccessKind {
        const segment = list.parent;
        if (!(segment instanceof NameSegmentNode)) return SymbolAccessKind.Read;
        const index = list.expressions.indexOf(operand);
        const signature = this.procedureSignature(this.semantic.bindings.get(segment.identifier));
        const formal = signature?.parameters[index];
        const access = this.formalAccess(formal, expression, symbol);
        if (access !== undefined) return access;
        if (this.builtinIdentifies(this.semantic.builtinBindings.get(segment.identifier), index)) {
            return SymbolAccessKind.Address;
        }
        return SymbolAccessKind.Read; // Otherwise this may be an array index.
    }

    private operatorFormal(operand: ExpressionNode): ProcedureParameterType | undefined {
        const application = operand.parent;
        let index: number;
        if (application instanceof DyadicExpressionNode) {
            if (application.left === operand) index = 0;
            else if (application.right === operand) index = 1;
            else return undefined;
        } else if (application instanceof MonadicExpressionNode && application.operand === operand) {
            index = 0;
        } else return undefined;
        const declaration = this.semantic.operators.bindings.get(application.operator);
        return declaration && this.semantic.operators.declarations.get(declaration)?.parameters[index];
    }

    private builtinIdentifies(builtin: BuiltinDefinition | undefined, index: number): boolean {
        return builtin?.signatures.some(signature =>
            (signature.parameters[index] ?? signature.repeatedParameter)?.byIdentification === true) ?? false;
    }

    private procedureSignature(symbol: SemanticSymbol | undefined): ProcedureType | undefined {
        if (symbol?.kind === SymbolKind.Procedure) return symbol.signature;
        if (symbol?.kind !== SymbolKind.DataObject && symbol?.kind !== SymbolKind.Parameter
            && symbol?.kind !== SymbolKind.Identification) return undefined;
        const type = symbol.type && this.underlying(symbol.type);
        if (type?.kind !== SemanticTypeKind.Reference) return undefined;
        const target = this.underlying(type.target);
        return target?.kind === SemanticTypeKind.Procedure ? target : undefined;
    }

    private formalAccess(
        formal: ProcedureParameterType | undefined, expression: ExpressionNode | undefined,
        symbol: SemanticSymbol
    ): SymbolAccessKind | undefined {
        if (!formal) return undefined;
        const expected = formal.type && this.underlying(formal.type);
        const actual = this.selectedType(expression);
        const referenceFormal = expected?.kind === SemanticTypeKind.Reference
            || expected?.kind === SemanticTypeKind.VoidReference;
        if (formal.byIdentification) {
            // A non-REF IDENT identifies the target of a typed REF actual,
            // while REF IDENT exposes the reference variable itself.
            if (expected && !referenceFormal && actual?.kind === SemanticTypeKind.Reference) {
                return SymbolAccessKind.Read;
            }
            return SymbolAccessKind.Address;
        }
        if (!referenceFormal) return undefined;
        // A selected REF component/element is a pointer value, not the
        // address of the containing aggregate. A bare procedure name passed
        // as REF PROC denotes its address, regardless of its result type.
        if (symbol.kind === SymbolKind.Procedure && expression instanceof NameExpressionNode
            && expression.segments.length === 1 && !expression.segments[0]!.suffix
            && expected?.kind === SemanticTypeKind.Reference
            && this.underlying(expected.target)?.kind === SemanticTypeKind.Procedure) {
            return SymbolAccessKind.Address;
        }
        const actualIsReference = actual
            ? actual.kind === SemanticTypeKind.Reference || actual.kind === SemanticTypeKind.VoidReference
            : this.isReference(symbol);
        return actualIsReference ? SymbolAccessKind.Read : SymbolAccessKind.Address;
    }

    private referenceTransfer(target: NameExpressionNode, value: NameExpressionNode): boolean {
        // The resolved expression type includes array indices and STRUCT
        // selectors. The base symbol alone may have a different type.
        const targetType = this.semantic.expressionTypes.get(target);
        const sourceType = this.semantic.expressionTypes.get(value);
        const resolvedTarget = targetType && this.underlying(targetType);
        const resolvedSource = sourceType && this.underlying(sourceType);
        if (!resolvedTarget) return false;
        const targetIsReference = resolvedTarget.kind === SemanticTypeKind.Reference
            || resolvedTarget.kind === SemanticTypeKind.VoidReference;
        const sourceIsReference = resolvedSource?.kind === SemanticTypeKind.Reference
            || resolvedSource?.kind === SemanticTypeKind.VoidReference;
        return targetIsReference && !sourceIsReference;
    }

    private returnedReference(node: ReturnStatementNode, expression: NameExpressionNode, symbol: SemanticSymbol): boolean {
        let ancestor: AstNode | undefined = node.parent;
        while (ancestor && !(ancestor instanceof ProcedureDeclarationNode)) {
            ancestor = ancestor.parent;
        }
        if (!(ancestor instanceof ProcedureDeclarationNode)) return false;
        const procedure = this.semantic.bindings.get(ancestor.name);
        const result = procedure?.kind === SymbolKind.Procedure
            ? procedure.signature?.resultType : undefined;
        const type = result && this.underlying(result);
        const actual = this.selectedType(expression);
        const actualIsReference = actual
            ? actual.kind === SemanticTypeKind.Reference || actual.kind === SemanticTypeKind.VoidReference
            : this.isReference(symbol);
        return (type?.kind === SemanticTypeKind.Reference || type?.kind === SemanticTypeKind.VoidReference)
            && !actualIsReference;
    }

    private isReference(symbol: SemanticSymbol | undefined): boolean {
        if (!symbol || !('type' in symbol)) return false;
        const type = symbol.type && this.underlying(symbol.type);
        return type?.kind === SemanticTypeKind.Reference || type?.kind === SemanticTypeKind.VoidReference;
    }

    private underlying(type: SemanticType, visited = new Set<object>()): SemanticType | undefined {
        if (type.kind !== SemanticTypeKind.Named) return type;
        if (visited.has(type.symbol)) return undefined;
        visited.add(type.symbol);
        const definition = this.semantic.typeDefinitions.get(type.symbol);
        return definition ? this.underlying(definition, visited) : undefined;
    }
}

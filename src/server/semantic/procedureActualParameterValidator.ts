// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceValue } from '../core/sourceValue';
import type { ExpressionNode } from '../ast/problem/expressions/expressionNode';
import { AstKind } from '../ast/astKind';
import { LiteralExpressionNode } from '../ast/problem/expressions/literalExpressionNode';
import { ParenthesizedExpressionNode } from '../ast/problem/expressions/parenthesizedExpressionNode';
import type { Environment } from './environment';
import { procedureAddressType } from './procedureAddressType';
import { classifyObjectExpression, classifyObjectExpressionInfo, expressionSource, isCharacterLiteralExpression } from './expressionObject';
import type { BuiltinSignature } from './builtins/builtinSignature';
import type { ProcedureType, ReferenceType, VoidReferenceType, SemanticType } from './semanticType';
import { SemanticTypeKind } from './semanticType';
import { matchOperatorScalarOperand, matchOperatorStructureOperand } from './operatorOperandTypeComparison';
import { characterTruncationForValueTransfer, isIdentificationTypeCompatible, isNilAssignableTo, isReferenceTransferCompatible, isTypeAssignable, isValueTransferCompatible, resolveReferenceTransferType, resolveIdentificationFieldType, semanticTypeEquals } from './semanticTypeComparison';

export type CharacterTransferDiagnosticContext =
    | { readonly kind: 'assignment' | 'return' }
    | { readonly kind: 'argument'; readonly target: SourceValue<string>; readonly position: number };

export interface ProcedureActualParameterValidationContext {
    /** Only the productive context records a contextual address decision. */
    recordProcedureAddress?(expression: ExpressionNode): void;
    resolveUnderlyingType(type: SemanticType): SemanticType | undefined;
    /** Receives declared types, preserving TYPE aliases for diagnostics;
     * validation itself uses resolved types. */
    reportInvalidFunctionArgumentType(
        source: SourceValue<string>, target: SourceValue<string>, position: number,
        expected: SemanticType, actual: SemanticType
    ): void;
    reportInvalidIdentificationArgument(source: SourceValue<string>, target: SourceValue<string>,
        position: number, formalName?: string, reason?: 'protected'): void;
    reportNilIdentificationArgument(
        source: SourceValue<string>, target: SourceValue<string>, position: number): void;
    reportReferenceVariableProtectionLoss(
        source: SourceValue<string>, target: SourceValue<string>, position: number): void;
    reportReferenceTargetProtectionLoss(
        source: SourceValue<string>, target: SourceValue<string>, position: number): void;
    reportMutableReferenceToCharacterLiteral(
        source: SourceValue<string>, target: SourceValue<string>, position: number): void;
    reportCharacterTruncation(source: SourceValue<string>, targetLength: number,
        sourceLength: number, context: CharacterTransferDiagnosticContext): void;
}

/** Result storage covered by the operator-only temporary IDENT rule.
 * Do not interpret a temporary REF value as an addressable pointer or target.
 */
function isTemporaryIdentificationType(type: SemanticType | undefined): boolean {
    switch (type?.kind) {
        case SemanticTypeKind.Fixed:
        case SemanticTypeKind.Float:
        case SemanticTypeKind.Bit:
        case SemanticTypeKind.Character:
        case SemanticTypeKind.Clock:
        case SemanticTypeKind.Duration:
        case SemanticTypeKind.Struct:
            return true;
        default:
            return false;
    }
}

export interface OperatorOperandValidation {
    readonly isReadOnlyTemporary: (expression: ExpressionNode) => boolean;
}

/** Identical argument rules for expression calls and CALL statements.
 * IDENT normally requires an object of the exact type. UH-PEARL accepts
 * NIL for non-REF IDENT (with a safety warning except for DATION). REF IDENT
 * requires an actual reference variable. Writable REF STRUCT[] IDENT also
 * accepts INV pointer variables and REF INV targets, with safety warnings.
 * REF by value accepts a compatible
 * reference or the address of a suitable object (RTOS-UH 5.6.2.6).
 * Non-IDENT scalars and structures are checked as value transfers, including
 * automatic dereferencing of typed REF actuals in non-REF contexts.
 */
export function validateProcedureActualParameters(
    target: SourceValue<string>, signature: ProcedureType,
    expressions: readonly (ExpressionNode | undefined)[],
    types: readonly (SemanticType | undefined)[],
    environment: Environment, context: ProcedureActualParameterValidationContext,
    operatorOperands?: OperatorOperandValidation
): boolean {
    let valid = true;
    for (let index = 0; index < signature.parameters.length; index++) {
        const formal = signature.parameters[index];
        const expression = expressions[index];
        const actual = types[index];
        if (!expression || !formal?.type) {
            valid = false;
            continue;
        }
        const expected = resolveReferenceTransferType(formal.type, type => context.resolveUnderlyingType(type));
        const source = expressionSource(expression) ?? target;
        // M12-M16: NIL can denote an absent non-REF IDENT actual. It is not
        // an addressable object or a reference variable. M17 rejects REF IDENT.
        if (formal.byIdentification && expected && !isReferenceType(expected)
            && isNilExpression(expression)) {
            if (expected.kind !== SemanticTypeKind.Dation) {
                context.reportNilIdentificationArgument(source, target, index + 1);
            }
            continue;
        }
        // Other literals or computed values cannot satisfy IDENT even if they
        // have no standalone type (NIL). Avoid duplicating type errors for names
        // that have not yet been resolved.
        // OPERATOR11/O20-O24: a protected operator operand may identify
        // the result storage of a function/operator, not arbitrary values.
        // Only the operator resolver supplies the provenance predicate.
        // Keep REF IDENT (pointer variables) and ordinary calls unchanged.
        const operatorTemporary = formal.byIdentification
            && isTemporaryIdentificationType(expected)
            && actual !== undefined && isTemporaryIdentificationType(context.resolveUnderlyingType(actual))
            && operatorOperands?.isReadOnlyTemporary(expression) === true;
        if (operatorTemporary && !formal.assignmentProtected) {
            context.reportInvalidIdentificationArgument(source, target, index + 1, undefined, 'protected');
            valid = false;
            continue;
        }
        if (formal.byIdentification && !operatorTemporary && classifyObjectExpression(expression, environment,
            type => context.resolveUnderlyingType(type)) === 'value') {
            context.reportInvalidIdentificationArgument(expressionSource(expression) ?? target,
                target, index + 1);
            valid = false;
            continue;
        }
        if (!expected) {
            valid = false;
            continue;
        }
        // NIL has no SemanticType. It is a reference value per value, but
        // cannot identify a reference variable.
        if (isNilExpression(expression)) {
            if (isNilAssignableTo(expected) && !formal.byIdentification) continue;
            if (!formal.byIdentification) {
                // Unrelated NIL type errors are currently reported by other
                // consumers (e.g. RETURN). Avoid an invented NIL type here.
                valid = false;
            }
            continue;
        }
        // For a REF PROC formal, a bare procedure name is a procedure
        // address, not the return value of an implicit function call.
        const address = expected.kind === SemanticTypeKind.Reference
            && expected.target.kind === SemanticTypeKind.Procedure
            ? procedureAddressType(expression, environment) : undefined;
        if (address) context.recordProcedureAddress?.(expression);
        const contextualActual = address ?? actual;
        if (!contextualActual) {
            valid = false;
            continue;
        }
        const received = resolveReferenceTransferType(contextualActual,
            type => context.resolveUnderlyingType(type));
        if (!received) {
            valid = false;
            continue;
        }
        // The generic writable REF IDENT exception concerns an actual pointer
        // variable, not an ordinary object or a REF-producing expression.
        const genericWritableIdentification = formal.byIdentification
            && expected.kind === SemanticTypeKind.VoidReference && !expected.targetInvariant;
        const object = classifyObjectExpressionInfo(expression, environment,
            type => context.resolveUnderlyingType(type));
        if (formal.byIdentification && !formal.assignmentProtected) {
            // A non-REF IDENT formal identifies the *target* of a REF actual.
            // INV REF only protects the pointer variable; REF INV protects the
            // identified object. For a REF IDENT formal, on the other hand, the
            // pointer variable itself is identified and its INV flag applies.
            const protectedObject = !isReferenceType(expected)
                && received.kind === SemanticTypeKind.Reference
                ? received.targetInvariant : object.assignmentProtected;
            if (object.category === 'object' && protectedObject === true
                && !(genericWritableIdentification && isReferenceType(received))) {
                context.reportInvalidIdentificationArgument(source, target, index + 1,
                    undefined, 'protected');
                valid = false;
                continue;
            }
        }
        if (isReferenceType(expected)) {
            if (formal.byIdentification) {
                // REF IDENT passes the pointer variable, not just an address.
                if (object.category === 'unknown') continue;
                if (object.category !== 'object' || !isReferenceType(received)) {
                    context.reportInvalidIdentificationArgument(source, target, index + 1);
                    valid = false;
                } else {
                    // The UH compiler also accepts REF INV through the generic
                    // writable VOID REF IDENT formal. This loses the protection
                    // guarantee: report a warning, not a speculative error.
                    // Typed REF IDENT formals stay exact, except that a REF to a
                    // virtual array accepts matching concrete-array references.
                    const genericWritable = genericWritableIdentification;
                    const losesProtection = genericWritable && received.targetInvariant;
                    const virtualReferenceFormal = expected.kind === SemanticTypeKind.Reference
                        && expected.target.kind === SemanticTypeKind.VirtualArray
                        && received.kind === SemanticTypeKind.Reference;
                    const compatible = genericWritable
                        ? isTypeAssignable(expected, received) || losesProtection
                        : virtualReferenceFormal
                            ? isTypeAssignable(expected, received)
                            : semanticTypeEquals(expected, received);
                    if (!compatible) {
                        context.reportInvalidFunctionArgumentType(source, target, index + 1,
                            formal.type, contextualActual);
                        valid = false;
                    } else {
                        // M01/M03/M04: generic REF IDENT may expose the pointer
                        // itself to writes, independently of REF INV on its target.
                        if (genericWritable && !formal.assignmentProtected
                            && object.assignmentProtected === true) {
                            context.reportReferenceVariableProtectionLoss(source, target, index + 1);
                        }
                        if (losesProtection) {
                            context.reportReferenceTargetProtectionLoss(source, target, index + 1);
                        }
                    }
                }
            } else {
                // UH-PEARL can pass a character literal's stable storage
                // address to a generic REF parameter. Do not infer this for
                // numeric constants or arbitrary computed expressions.
                if (expected.kind === SemanticTypeKind.VoidReference
                    && received.kind === SemanticTypeKind.Character
                    && isCharacterLiteralExpression(expression)) {
                    // M29 and TEST11/O06 confirm the read-only exception.
                    // M30 and TEST11/O00-O05/O12 reject writable generic REF,
                    // including different literals and procedure bodies.
                    if (!expected.targetInvariant) {
                        context.reportMutableReferenceToCharacterLiteral(source, target, index + 1);
                        valid = false;
                    }
                    continue;
                }
                const compatible = isReferenceTransferCompatible(expected, received, object);
                if (compatible === false) {
                    context.reportInvalidFunctionArgumentType(source, target, index + 1,
                        formal.type, contextualActual);
                    valid = false;
                }
            }
            continue;
        }
        if (formal.byIdentification) {
            const objectClass = classifyObjectExpression(expression, environment,
                type => context.resolveUnderlyingType(type));
            if (objectClass === 'unknown') continue;
            // A typed REF actual identifies its target for a non-REF IDENT
            // formal. Check that target just like a directly named object;
            // do not silently accept a reference to an unrelated type.
            // A VOID reference has no known target type and cannot establish
            // exact IDENT compatibility.
            const identifiedType = received.kind === SemanticTypeKind.Reference
                ? received.target : received;
            const formalField = expected.kind === SemanticTypeKind.VirtualArray;
            const normalizeField = (type: SemanticType) => resolveIdentificationFieldType(
                type, candidate => context.resolveUnderlyingType(candidate));
            const formalType = formalField ? normalizeField(expected) : expected;
            const actualType = formalField ? normalizeField(identifiedType) : identifiedType;
            if (!formalType || !actualType) { valid = false; continue; }
            const structureMatch = operatorOperands ? matchOperatorStructureOperand(expected, received) : undefined;
            if (!(structureMatch ?? isIdentificationTypeCompatible(formalType, actualType))) {
                context.reportInvalidFunctionArgumentType(source, target, index + 1,
                    formal.type, contextualActual);
                valid = false;
            }
            continue;
        }
        // For non-REF formals, a typed REF actual is dereferenced to its
        // target *value*. REF formals were checked above without dereference.
        // We keep the original actual type in the diagnostic, which is useful
        // when the implicit conversion itself is incompatible.
        // An operator VALUE operand matches the measured scalar type class,
        // even when an ordinary value transfer would narrow the precision.
        // Keep IDENT/protection and REF checks above, and all PROC transfers,
        // independent of this operator-only rule.
        const scalarMatch = operatorOperands ? matchOperatorScalarOperand(expected, received) : undefined;
        const structureMatch = operatorOperands ? matchOperatorStructureOperand(expected, received) : undefined;
        const compatibility = scalarMatch ?? structureMatch ?? isValueTransferCompatible(expected, received);
        if (compatibility === false) {
            context.reportInvalidFunctionArgumentType(source, target, index + 1,
                formal.type, contextualActual);
            valid = false;
        } else if (compatibility === true) {
            const truncation = characterTruncationForValueTransfer(expected, received);
            if (truncation) {
                context.reportCharacterTruncation(source, truncation.targetLength,
                    truncation.sourceLength, { kind: 'argument', target, position: index + 1 });
            }
        }
    }
    return valid;
}

/** Shared built-in IDENT rule for both expression calls and CALL statements.
 * The pattern/signature matcher remains responsible for operand types.
 */
export function validateBuiltinIdentificationParameters(
    target: SourceValue<string>, signature: BuiltinSignature,
    expressions: readonly (ExpressionNode | undefined)[],
    environment: Environment, context: ProcedureActualParameterValidationContext
): boolean {
    let valid = true;
    for (let index = 0; index < expressions.length; index++) {
        const formal = signature.parameters[index] ?? signature.repeatedParameter;
        const actual = expressions[index];
        if (!formal?.byIdentification || !actual) continue;
        const objectClass = classifyObjectExpression(actual, environment,
            type => context.resolveUnderlyingType(type));
        if (objectClass !== 'value') continue;
        context.reportInvalidIdentificationArgument(expressionSource(actual) ?? target,
            target, index + 1, formal.displayName ?? formal.name);
        valid = false;
    }
    return valid;
}

function isReferenceType(type: SemanticType): type is ReferenceType | VoidReferenceType {
    return type.kind === SemanticTypeKind.Reference || type.kind === SemanticTypeKind.VoidReference;
}

function isNilExpression(expression: ExpressionNode): boolean {
    let current: ExpressionNode | undefined = expression;
    while (current?.kind === AstKind.ParenthesizedExpression) {
        current = (current as ParenthesizedExpressionNode).expression;
    }
    return current?.kind === AstKind.LiteralExpression
        && (current as LiteralExpressionNode).literal.value === 'NIL';
}


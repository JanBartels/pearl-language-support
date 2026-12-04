// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { ExpressionNode } from '../ast/problem/expressions/expressionNode';
import type { SourceValue } from '../core/sourceValue';
import type { Environment } from './environment';
import { classifyObjectExpression } from './expressionObject';
import { visibleOperatorOverloads, type OperatorOverload } from './operatorDeclarationIndex';
import { validateProcedureActualParameters, type ProcedureActualParameterValidationContext } from './procedureActualParameterValidator';
import { SemanticTypeKind, type ProcedureType, type SemanticType } from './semanticType';
import { matchOperatorScalarOperand, matchOperatorStructureOperand } from './operatorOperandTypeComparison';
import { isValueTransferCompatible, resolveReferenceTransferType, semanticTypeEquals } from './semanticTypeComparison';

export type OperatorResolution =
    | { readonly kind: 'none' | 'unresolved' | 'inapplicable' }
    | { readonly kind: 'rejected'; readonly overload: OperatorOverload; readonly unknownOperand: boolean }
    | { readonly kind: 'bound'; readonly overload: OperatorOverload; readonly resultType: SemanticType };

function signature(overload: OperatorOverload): ProcedureType {
    return { kind: SemanticTypeKind.Procedure, callingConvention: 'PEARL',
        parameters: overload.parameters, hasResult: true, resultType: overload.resultType };
}

/** Candidate probes never publish diagnostics. Only the winner is validated
 * again with the real diagnostic context. */
function probeContext(context: ProcedureActualParameterValidationContext): ProcedureActualParameterValidationContext {
    return {
        resolveUnderlyingType: type => context.resolveUnderlyingType(type),
        reportInvalidFunctionArgumentType() {}, reportInvalidIdentificationArgument() {},
        reportNilIdentificationArgument() {}, reportReferenceVariableProtectionLoss() {},
        reportReferenceTargetProtectionLoss() {}, reportMutableReferenceToCharacterLiteral() {},
        reportCharacterTruncation() {}
    };
}

/** Type eligibility, without ranking exact declarations or aliases.
 * Unmeasured combinations still require the legacy transfer probe;
 * their type-only eligibility has not been established. */
function operandMatch(formal: SemanticType, actual: SemanticType,
    resolve: (type: SemanticType) => SemanticType | undefined): 'match' | 'legacy' | 'mismatch' {
    const expected = resolveReferenceTransferType(formal, resolve);
    const received = resolveReferenceTransferType(actual, resolve);
    if (!expected || !received) return 'mismatch';
    const scalarMatch = matchOperatorScalarOperand(expected, received);
    const structureMatch = matchOperatorStructureOperand(expected, received);
    if (scalarMatch === false || structureMatch === false) return 'mismatch';
    if (scalarMatch === true || structureMatch === true) return 'match';
    const ref = expected.kind === SemanticTypeKind.Reference || expected.kind === SemanticTypeKind.VoidReference;
    if (ref || expected.kind === SemanticTypeKind.VirtualArray || expected.kind === SemanticTypeKind.Dation) return 'legacy';
    const effectiveValue = received.kind === SemanticTypeKind.Reference ? received.target : received;
    return semanticTypeEquals(expected, effectiveValue) || isValueTransferCompatible(expected, received) === true
        ? 'legacy' : 'mismatch';
}

export function resolveOperatorOverload(operator: SourceValue<string>,
    operands: readonly ExpressionNode[], types: readonly (SemanticType | undefined)[],
    environment: Environment, context: ProcedureActualParameterValidationContext,
    isReadOnlyOperatorOperandTemporary: (expression: ExpressionNode) => boolean): OperatorResolution {
    if (operands.length !== 1 && operands.length !== 2) return { kind: 'none' };
    const candidates = visibleOperatorOverloads(environment, operator.value, operands.length);
    if (!candidates.length) return { kind: 'none' };
    if (types.some(type => !type)) return { kind: 'unresolved' };
    const resolve = (type: SemanticType) => context.resolveUnderlyingType(type);
    const operandValidation = { isReadOnlyTemporary: isReadOnlyOperatorOperandTemporary };
    // Preserve conservative recovery for incomplete visible signatures.
    if (candidates.some(overload => !overload.resultType || !resolve(overload.resultType)
        || overload.parameters.some(parameter => !parameter.type || !resolve(parameter.type)))) {
        return { kind: 'unresolved' };
    }
    for (const overload of candidates) {
        const matches = overload.parameters.map((parameter, index) => operandMatch(parameter.type!, types[index]!, resolve));
        if (matches.includes('mismatch')) continue;
        const unknownOperand = overload.parameters.some((parameter, index) => parameter.byIdentification
            && classifyObjectExpression(operands[index]!, environment, resolve) === 'unknown');
        // Only unmeasured formal families still need a side-effect-free
        // transfer probe for eligibility. A measured type match has already
        // selected its declaration, regardless of the transfer outcome.
        if (matches.includes('legacy') && (unknownOperand
            || !validateProcedureActualParameters(operator, signature(overload), operands, types,
                environment, probeContext(context), operandValidation))) continue;
        if (unknownOperand) return { kind: 'rejected', overload, unknownOperand: true };
        const valid = validateProcedureActualParameters(operator, signature(overload), operands, types,
            environment, context, operandValidation);
        if (!valid) return { kind: 'rejected', overload, unknownOperand: false };
        return { kind: 'bound', overload, resultType: overload.resultType! };
    }
    return { kind: 'inapplicable' };
}

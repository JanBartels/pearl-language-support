// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { ExpressionNode } from '../ast/problem/expressions/expressionNode';
import type { SourceValue } from '../core/sourceValue';
import type { Environment } from './environment';
import { classifyObjectExpression } from './expressionObject';
import { visibleOperatorOverloads, type OperatorOverload } from './operatorDeclarationIndex';
import { validateProcedureActualParameters, type ProcedureActualParameterValidationContext } from './procedureActualParameterValidator';
import { SemanticTypeKind, type ProcedureType, type SemanticType } from './semanticType';
import { isValueTransferCompatible, resolveReferenceTransferType, semanticTypeEquals } from './semanticTypeComparison';

export type OperatorResolution =
    | { readonly kind: 'none' | 'unresolved' | 'inapplicable' }
    | { readonly kind: 'ambiguous'; readonly candidates: readonly OperatorOverload[] }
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

/** Provisional ranking: exact declared type, exact effective type, then
 * a proven ordinary parameter transfer. Keep nominal compound types distinct. */
function operandRank(formal: SemanticType, actual: SemanticType,
    resolve: (type: SemanticType) => SemanticType | undefined): number | undefined {
    const expected = resolveReferenceTransferType(formal, resolve);
    const received = resolveReferenceTransferType(actual, resolve);
    if (!expected || !received) return undefined;
    if (semanticTypeEquals(formal, actual)) return 0;
    const ref = expected.kind === SemanticTypeKind.Reference || expected.kind === SemanticTypeKind.VoidReference;
    const originalValue = !ref && actual.kind === SemanticTypeKind.Reference ? actual.target : actual;
    const effectiveValue = !ref && received.kind === SemanticTypeKind.Reference ? received.target : received;
    if (expected.kind === SemanticTypeKind.Struct && effectiveValue.kind === SemanticTypeKind.Struct
        && formal.kind === SemanticTypeKind.Named && originalValue.kind === SemanticTypeKind.Named
        && !semanticTypeEquals(formal, originalValue)) return undefined;
    if (semanticTypeEquals(expected, effectiveValue)) return 1;
    if (ref || expected.kind === SemanticTypeKind.VirtualArray || expected.kind === SemanticTypeKind.Dation) return 2;
    return isValueTransferCompatible(expected, received) === true ? 2 : undefined;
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
    const matches: { overload: OperatorOverload; resultType: SemanticType; ranks: number[] }[] = [];
    let incomplete = false;
    for (const overload of candidates) {
        if (!overload.resultType || !resolve(overload.resultType)
            || overload.parameters.some(parameter => !parameter.type || !resolve(parameter.type))) {
            incomplete = true;
            continue;
        }
        const ranks = overload.parameters.map((parameter, index) => operandRank(parameter.type!, types[index]!, resolve));
        if (ranks.some(rank => rank === undefined)) continue;
        if (overload.parameters.some((parameter, index) => parameter.byIdentification
            && classifyObjectExpression(operands[index]!, environment, resolve) === 'unknown')) continue;
        if (!validateProcedureActualParameters(operator, signature(overload), operands, types,
            environment, probeContext(context), isReadOnlyOperatorOperandTemporary)) continue;
        matches.push({ overload, resultType: overload.resultType, ranks: ranks as number[] });
    }
    if (incomplete) return { kind: 'unresolved' };
    const best = matches.filter(candidate => !matches.some(other => other !== candidate
        && other.ranks.every((rank, i) => rank <= candidate.ranks[i]!)
        && other.ranks.some((rank, i) => rank < candidate.ranks[i]!)));
    if (!best.length) return { kind: 'inapplicable' };
    if (best.length !== 1) return { kind: 'ambiguous', candidates: best.map(match => match.overload) };
    const selected = best[0]!;
    validateProcedureActualParameters(operator, signature(selected.overload), operands, types, environment, context, isReadOnlyOperatorOperandTemporary);
    return { kind: 'bound', overload: selected.overload, resultType: selected.resultType };
}

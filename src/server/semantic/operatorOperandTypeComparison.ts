// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { SemanticTypeKind, type SemanticType } from './semanticType';
import { RTOS_UH_DEFAULT_TYPE_LENGTHS } from './semanticTypeComparison';

/**
 * Operator-only scalar type matching (OPERATOR12/P00-P03, P18-P19).
 * Inputs have resolved aliases, including the target of a typed REF.
 * A non-REF operand can designate that target; REF formals are not
 * covered by these measurements. Do not normalize the stored types:
 * the original precision and length remain relevant elsewhere.
 * Undefined leaves unmeasured combinations to the existing rules.
 */
export function matchOperatorScalarOperand(
    formal: SemanticType, actual: SemanticType
): boolean | undefined {
    const value = actual.kind === SemanticTypeKind.Reference ? actual.target : actual;
    if (formal.kind !== value.kind) return undefined;
    const defaults = RTOS_UH_DEFAULT_TYPE_LENGTHS;
    switch (formal.kind) {
        case SemanticTypeKind.Fixed: {
            if (value.kind !== SemanticTypeKind.Fixed) return undefined;
            const expected = formal.precision ?? defaults.fixed;
            const received = value.precision ?? defaults.fixed;
            if (!Number.isInteger(expected) || expected < 1 || expected > 31
                || !Number.isInteger(received) || received < 1 || received > 31) return undefined;
            return (expected <= 15) === (received <= 15);
        }
        case SemanticTypeKind.Float:
            // P18 measures 24/53 in both directions. Generalize to the
            // FLOAT family provisionally, not to mixed numeric families.
            return true;
        case SemanticTypeKind.Character:
            return value.kind === SemanticTypeKind.Character
                ? (formal.length ?? defaults.character) === (value.length ?? defaults.character)
                : undefined;
        case SemanticTypeKind.Bit:
            return value.kind === SemanticTypeKind.Bit
                ? (formal.length ?? defaults.bit) === (value.length ?? defaults.bit)
                : undefined;
        default:
            return undefined;
    }
}

/** P10/P11: aliases resolve to the original STRUCT declaration, not a
 * structurally equivalent declaration. Inputs are resolved at the REF boundary.
 * SourceValue identity distinguishes separate include executions and survives
 * repeated resolution of the same AST declaration and graph transport.
 * For synthetic types without a declaration, only object identity is known.
 * REF formals and other compound types retain their existing rules. */
export function matchOperatorStructureOperand(
    formal: SemanticType, actual: SemanticType
): boolean | undefined {
    const value = actual.kind === SemanticTypeKind.Reference ? actual.target : actual;
    if (formal.kind !== SemanticTypeKind.Struct || value.kind !== SemanticTypeKind.Struct)
        return undefined;
    return formal === value || (formal.origin !== undefined && formal.origin === value.origin);
}

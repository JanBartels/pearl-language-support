// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { dationSupportsDirection } from './dationCapabilities';
import { SemanticTypeKind } from './semanticType';
import type { ProcedureType, SemanticType } from './semanticType';
import type { ReferenceTransferSourceInfo } from './expressionObject';

/**
 * Effective default lengths in RTOS-UH/PEARL 90 (manual section 5.1).
 * LENGTH declarations can override these defaults. The caller must pass the
 * effective lengths once LENGTH is represented by the semantic environment.
 */
export interface SimpleTypeLengths {
    readonly fixed: number;
    readonly float: number;
    readonly bit: number;
    readonly character: number;
}

export const RTOS_UH_DEFAULT_TYPE_LENGTHS: SimpleTypeLengths = {
    fixed: 15,
    float: 23,
    bit: 1,
    character: 1
};

/**
 * Semantic normalization, leaving the syntax tree and original type spelling
 * untouched. In particular, REF STRUCT[] stays a distinct VOID-reference.
 * Named types retain their symbol identity and are not unfolded here.
 */
export function canonicalizeSemanticType(
    type: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): SemanticType {
    switch (type.kind) {
        case SemanticTypeKind.Fixed:
            return { kind: type.kind, precision: type.precision ?? lengths.fixed };
        case SemanticTypeKind.Float:
            return { kind: type.kind, precision: type.precision ?? lengths.float };
        case SemanticTypeKind.Bit:
            return { kind: type.kind, length: type.length ?? lengths.bit };
        case SemanticTypeKind.Character:
            return { kind: type.kind, length: type.length ?? lengths.character };
        case SemanticTypeKind.Array:
            return { ...type, elementType: canonicalizeSemanticType(type.elementType, lengths) };
        case SemanticTypeKind.VirtualArray:
            return { ...type, elementType: canonicalizeSemanticType(type.elementType, lengths) };
        case SemanticTypeKind.Struct:
            return { ...type, components: type.components.map(component => ({
                ...component, type: canonicalizeSemanticType(component.type, lengths)
            })) };
        case SemanticTypeKind.Reference:
            return { ...type, target: canonicalizeSemanticType(type.target, lengths) };
        case SemanticTypeKind.Procedure:
            return {
                ...type,
                parameters: type.parameters.map(parameter => ({
                    ...parameter,
                    type: parameter.type
                        ? canonicalizeSemanticType(parameter.type, lengths)
                        : undefined
                })),
                resultType: type.resultType
                    ? canonicalizeSemanticType(type.resultType, lengths)
                    : undefined
            };
        default:
            return type;
    }
}

/** Exact semantic type identity. No VOID wildcard and no NIL pseudo-type. */
export function semanticTypeEquals(
    left: SemanticType,
    right: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean {
    return identical(
        canonicalizeSemanticType(left, lengths),
        canonicalizeSemanticType(right, lengths)
    );
}

function identical(left: SemanticType, right: SemanticType): boolean {
    if (left.kind !== right.kind) return false;
    switch (left.kind) {
        case SemanticTypeKind.Fixed:
            return right.kind === SemanticTypeKind.Fixed && left.precision === right.precision;
        case SemanticTypeKind.Float:
            return right.kind === SemanticTypeKind.Float && left.precision === right.precision;
        case SemanticTypeKind.Bit:
            return right.kind === SemanticTypeKind.Bit && left.length === right.length;
        case SemanticTypeKind.Character:
            return right.kind === SemanticTypeKind.Character && left.length === right.length;
        case SemanticTypeKind.Clock:
        case SemanticTypeKind.Duration:
        case SemanticTypeKind.Sema:
        case SemanticTypeKind.Bolt:
        case SemanticTypeKind.Interrupt:
        case SemanticTypeKind.Task:
            return true;
        case SemanticTypeKind.VoidReference:
            return right.kind === SemanticTypeKind.VoidReference
                && left.targetInvariant === right.targetInvariant;
        case SemanticTypeKind.Dation:
            return right.kind === SemanticTypeKind.Dation
                && left.direction === right.direction
                && left.dationClass === right.dationClass;
        case SemanticTypeKind.Array:
            return right.kind === SemanticTypeKind.Array
                && left.dimensions.length === right.dimensions.length
                && left.dimensions.every((dimension, index) =>
                    dimension.lowerBound === right.dimensions[index].lowerBound
                    && dimension.upperBound === right.dimensions[index].upperBound)
                && identical(left.elementType, right.elementType);
        case SemanticTypeKind.VirtualArray:
            return right.kind === SemanticTypeKind.VirtualArray
                && left.rank === right.rank
                && identical(left.elementType, right.elementType);
        case SemanticTypeKind.Struct:
            return right.kind === SemanticTypeKind.Struct
                && left.components.length === right.components.length
                && left.components.every((component, index) =>
                    component.name.value === right.components[index].name.value
                    && identical(component.type, right.components[index].type));
        case SemanticTypeKind.Reference:
            return right.kind === SemanticTypeKind.Reference
                && left.targetInvariant === right.targetInvariant
                && identical(left.target, right.target);
        case SemanticTypeKind.Procedure:
            return right.kind === SemanticTypeKind.Procedure
                && left.callingConvention === right.callingConvention
                && left.hasResult === right.hasResult
                && left.parameters.length === right.parameters.length
                && left.parameters.every((parameter, index) => {
                    const other = right.parameters[index];
                    // Missing types mean unresolved semantics, not a wildcard.
                    return parameter.byIdentification === other.byIdentification
                        && parameter.assignmentProtected === other.assignmentProtected
                        && parameter.type !== undefined
                        && other.type !== undefined
                        && identical(parameter.type, other.type);
                })
                && (!left.hasResult || (left.resultType !== undefined
                    && right.resultType !== undefined
                    && identical(left.resultType, right.resultType)));
        case SemanticTypeKind.Named:
            return right.kind === SemanticTypeKind.Named && left.symbol === right.symbol;
    }
}

/**
 * IDENT binds an actual object to a formal object. An ordinary formal needs
 * the same type (no widening). A virtual array formal describes the rank and
 * element type, but deliberately imposes no concrete index bounds.
 *
 * DATION without a direction qualifier is a documented RTOS-UH wildcard for
 * IN/OUT/INOUT, not an unresolved or unknown type (section 5.7.10).
 * An explicit INOUT actual also supplies either individual direction.
 *
 * The caller resolves top-level TYPE aliases. Nested Named types retain their
 * identity as in semanticTypeEquals; no broad structural coercion is added.
 */
export function isIdentificationTypeCompatible(
    formal: SemanticType,
    actual: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean {
    if (formal.kind === SemanticTypeKind.VirtualArray) {
        if (actual.kind !== SemanticTypeKind.Array
            && actual.kind !== SemanticTypeKind.VirtualArray) return false;
        const actualRank = actual.kind === SemanticTypeKind.Array
            ? actual.dimensions.length : actual.rank;
        return formal.rank === actualRank
            && semanticTypeEquals(formal.elementType, actual.elementType, lengths);
    }
    if (formal.kind === SemanticTypeKind.Dation && actual.kind === SemanticTypeKind.Dation) {
        return formal.dationClass === actual.dationClass
            && (formal.direction === undefined || formal.direction === actual.direction
                || (actual.direction !== undefined && formal.direction !== 'INOUT'
                    && dationSupportsDirection(actual, formal.direction)));
    }
    return semanticTypeEquals(formal, actual, lengths);
}

/** Resolve scalar TYPE aliases at the virtual IDENT field boundary only.
 * Retain nominal identity of compound element types and do not descend into
 * STRUCTs or REF types. Unresolved aliases cannot establish compatibility.
 */
export function resolveIdentificationFieldType(
    type: SemanticType,
    resolveType: (type: SemanticType) => SemanticType | undefined
): SemanticType | undefined {
    if (type.kind !== SemanticTypeKind.Array && type.kind !== SemanticTypeKind.VirtualArray)
        return type;
    if (type.elementType.kind !== SemanticTypeKind.Named) return type;
    const element = resolveType(type.elementType);
    if (!element) return undefined;
    return isSimpleValueType(element) ? { ...type, elementType: element } : type;
}

/** A virtual array reference describes rank and element type, not bounds.
 * This is intentionally directional: REF () FIXED may refer to FIXED(100),
 * but a reference with concrete bounds is not established by a virtual one.
 * Used for both reference assignment and INIT address targets; target INV
 * protection is checked separately at the reference boundary.
 */
export function isReferenceTargetCompatible(
    destination: SemanticType,
    source: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean {
    if (destination.kind === SemanticTypeKind.VirtualArray) {
        if (source.kind !== SemanticTypeKind.Array
            && source.kind !== SemanticTypeKind.VirtualArray) return false;
        const rank = source.kind === SemanticTypeKind.Array
            ? source.dimensions.length : source.rank;
        return destination.rank === rank
            && semanticTypeEquals(destination.elementType, source.elementType, lengths);
    }
    return semanticTypeEquals(destination, source, lengths);
}

/**
 * Type compatibility for assigning an already typed REF value. This is
 * deliberately directional: a typed reference can be stored in a VOID REF,
 * but a VOID REF is not considered identical to a typed reference.
 * NIL is not a type and is handled separately by isNilAssignableTo().
 */
export function isTypeAssignable(
    target: SemanticType,
    source: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean {
    if (semanticTypeEquals(target, source, lengths)) return true;

    // RTOS-UH permits a generic REF STRUCT[] (VOID REF) value to be stored
    // in a typed REF destination. This does not establish type identity:
    // IDENT and REF PROC signature comparisons remain exact.
    if (target.kind === SemanticTypeKind.Reference
        && source.kind === SemanticTypeKind.VoidReference) {
        return target.targetInvariant || !source.targetInvariant;
    }

    // A read-only reference can point to a writable object, but never vice versa.
    if (target.kind === SemanticTypeKind.Reference
        && source.kind === SemanticTypeKind.Reference) {
        return (target.targetInvariant || !source.targetInvariant)
            && isReferenceTargetCompatible(target.target, source.target, lengths);
    }

    // VOID references accept arbitrary referenced types while preserving INV.
    if (target.kind === SemanticTypeKind.VoidReference
        && (source.kind === SemanticTypeKind.Reference
            || source.kind === SemanticTypeKind.VoidReference)) {
        return target.targetInvariant || !source.targetInvariant;
    }

    return false;
}


/**
 * A reference-valued result or value parameter can receive either a reference
 * value or an address of an object or protected character literal storage.
 * Unlike a value transfer, it must never
 * implicitly dereference a reference actual.
 *
 * An unknown object category/protection is not a license to report an error:
 * the caller may still be processing a syntactically valid but unresolved name.
 * The caller selects the source classification; the legacy REF parameter
 * literal exception remains separate until the UH probes are evaluated.
 */
export function isReferenceTransferCompatible(
    target: SemanticType,
    source: SemanticType,
    object: ReferenceTransferSourceInfo,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean | undefined {
    if (target.kind !== SemanticTypeKind.Reference
        && target.kind !== SemanticTypeKind.VoidReference) return false;
    if (source.kind === SemanticTypeKind.Reference
        || source.kind === SemanticTypeKind.VoidReference) {
        return isTypeAssignable(target, source, lengths);
    }
    if (object.category === 'literal-storage') {
        // Unlike a value transfer, literal storage cannot be widened or
        // copied to a writable reference. Compare the exact referenced type.
        return source.kind === SemanticTypeKind.Character
            && isTypeAssignable(target, {
                kind: SemanticTypeKind.Reference,
                target: source,
                targetInvariant: true
            }, lengths);
    }
    if (object.category === 'unknown'
        || (object.category === 'object' && object.assignmentProtected === undefined)) {
        return undefined;
    }
    if (object.category !== 'object' || object.assignmentProtected === undefined) return false;
    return isTypeAssignable(target, {
        kind: SemanticTypeKind.Reference,
        target: source,
        targetInvariant: object.assignmentProtected
    }, lengths);
}

/** UH assignment/RETURN policy. Keep the general type predicate and the
 * parameter/INIT policies separate. A protection loss is not type identity.
 */
export type ReferenceTransferResult = 'compatible' | 'incompatible' | 'unknown'
    | 'structure-protection-loss' | 'protected-reference-variable';

export function checkReferenceTransfer(
    target: SemanticType,
    source: SemanticType,
    object: ReferenceTransferSourceInfo,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): ReferenceTransferResult {
    const compatible = isReferenceTransferCompatible(target, source, object, lengths);
    if (target.kind !== SemanticTypeKind.Reference
        && target.kind !== SemanticTypeKind.VoidReference) return 'incompatible';
    const sourceIsReference = source.kind === SemanticTypeKind.Reference
        || source.kind === SemanticTypeKind.VoidReference;
    // L18: a directly selected INV REF variable cannot be copied to a writable
    // REF. Do not confuse INV on the variable with INV on its target.
    if (compatible === true && !target.targetInvariant && sourceIsReference
        && object.category === 'object' && object.assignmentProtected
        && object.protectionOrigin === 'direct-object') return 'protected-reference-variable';
    // L05/L07/L20/L28: taking the address of a component of an INV IDENT
    // structure is accepted despite the inherited protection. Exact target
    // compatibility still matters. Do not relax REF INV values or literals.
    if (compatible === false && !target.targetInvariant && !sourceIsReference
        && object.category === 'object' && object.assignmentProtected
        && object.protectionOrigin === 'ident-structure-component'
        && isReferenceTransferCompatible(target, source,
            { category: 'object', assignmentProtected: false }, lengths) === true) {
        return 'structure-protection-loss';
    }
    return compatible === undefined ? 'unknown' : compatible ? 'compatible' : 'incompatible';
}

/** Resolve aliases at a REF boundary, without recursively flattening STRUCTs. */
export function resolveReferenceTransferType(
    type: SemanticType,
    resolveType: (type: SemanticType) => SemanticType | undefined
): SemanticType | undefined {
    const resolved = resolveType(type);
    if (!resolved || resolved.kind !== SemanticTypeKind.Reference) return resolved;
    const target = resolveType(resolved.target);
    return target ? { ...resolved, target } : undefined;
}

/**
 * Value transfer uses the same scalar widening rules as an assignment.
 * This is deliberately distinct from exact type identity and from REF
 * compatibility; callers must resolve TYPE aliases and handle reference
 * dereferencing and IDENT parameters separately.
 *
 * Default lengths are effective only for this comparison. Neither original
 * SemanticType nor the syntax tree is modified.
 */
export function isScalarValueAssignable(
    target: SemanticType,
    source: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean {
    const to = canonicalizeSemanticType(target, lengths);
    const from = canonicalizeSemanticType(source, lengths);
    if (to.kind === SemanticTypeKind.Fixed && from.kind === SemanticTypeKind.Fixed) {
        return to.precision! >= from.precision!;
    }
    if (to.kind === SemanticTypeKind.Float && from.kind === SemanticTypeKind.Fixed) {
        // RTOS-UH accepts the implicit FIXED -> FLOAT conversion independently
        // of the FIXED precision (e.g. FIXED(31) -> FLOAT(23)). The bit counts
        // describe different representations and cannot be compared directly.
        return true;
    }
    if (to.kind === SemanticTypeKind.Float && from.kind === SemanticTypeKind.Float) {
        return to.precision! >= from.precision!;
    }
    if (to.kind === SemanticTypeKind.Bit && from.kind === SemanticTypeKind.Bit) {
        return to.length! >= from.length!;
    }
    // RTOS-UH copies CHAR values by truncating or blank-padding as needed.
    // This is a value-transfer rule for assignments and non-IDENT parameters;
    // IDENT still requires exact lengths via isIdentificationTypeCompatible().
    if (to.kind === SemanticTypeKind.Character && from.kind === SemanticTypeKind.Character) {
        return true;
    }
    return semanticTypeEquals(target, source, lengths);
}

/**
 * Compatibility of a value transfer (as opposed to IDENT or REF assignment).
 * A non-REF formal parameter receives a copy of the actual value. A typed
 * REF actual is implicitly dereferenced in this context (RTOS-UH 5.6.2.3).
 *
 * Undefined deliberately means that this combination cannot yet be checked:
 * notably a VOID reference with an unknown target, or a virtual array whose
 * by-value rules are not implemented. The caller must not turn those cases
 * into speculative diagnostics. Top-level TYPE aliases must be resolved by
 * the caller; no AST type information is rewritten here.
 */
export function isValueTransferCompatible(
    target: SemanticType,
    source: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean | undefined {
    // REF destinations require address/reference compatibility, not a copy
    // of the referenced value. Preserve this even if the source is a REF.
    if (target.kind === SemanticTypeKind.Reference || target.kind === SemanticTypeKind.VoidReference)
        return undefined;
    if (source.kind === SemanticTypeKind.VoidReference) return undefined;
    // One automatic dereference is justified by the value context. Further
    // REF levels must not be silently peeled off without their own rules.
    if (source.kind === SemanticTypeKind.Reference) {
        if (source.target.kind === SemanticTypeKind.Reference
            || source.target.kind === SemanticTypeKind.VoidReference) return undefined;
        return isValueTransferCompatible(target, source.target, lengths);
    }
    if (isSimpleValueType(target) || isSimpleValueType(source)) {
        if (!isSimpleValueType(target) || !isSimpleValueType(source)) return false;
        return isScalarValueAssignable(target, source, lengths);
    }
    // Structures can be passed by value, but without scalar widening inside
    // their components (PEARL 90 sections 6.3.2 and 8.2).
    if (target.kind === SemanticTypeKind.Struct || source.kind === SemanticTypeKind.Struct) {
        if (target.kind !== SemanticTypeKind.Struct || source.kind !== SemanticTypeKind.Struct)
            return false;
        return semanticTypeEquals(target, source, lengths);
    }
    return undefined;
}

/** A known length reduction during a CHAR value copy, not a type error. */
export interface CharacterTruncation {
    readonly targetLength: number;
    readonly sourceLength: number;
}

/**
 * Determine possible CHAR truncation separately from value compatibility.
 * The caller must resolve top-level TYPE aliases first. A single typed REF
 * is dereferenced, exactly as for isValueTransferCompatible().
 * Only the type lengths are compared: actual run-time content may be shorter.
 */
export function characterTruncationForValueTransfer(
    target: SemanticType,
    source: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): CharacterTruncation | undefined {
    if (target.kind !== SemanticTypeKind.Character) return undefined;
    const value = source.kind === SemanticTypeKind.Reference ? source.target : source;
    if (value.kind !== SemanticTypeKind.Character) return undefined;
    const targetLength = target.length ?? lengths.character;
    const sourceLength = value.length ?? lengths.character;
    return sourceLength > targetLength ? { targetLength, sourceLength } : undefined;
}

/**
 * Assignment compatibility is distinct from parameter value transfer.
 * FIXED/FLOAT assignments permit safe widening, never implicit narrowing;
 * BIT/CHAR assignments truncate or pad. Parameter rules remain independent.
 */
export function isAssignmentValueCompatible(
    target: SemanticType,
    source: SemanticType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean | undefined {
    // RTOS-UH distinguishes precision from string length in assignments:
    // FIXED/FLOAT may widen but require FIT for narrowing; BIT values
    // are truncated or zero-padded. CHAR values are truncated or blank-padded
    // by the existing scalar transfer rule. Neither rule relaxes IDENT.
    const to = canonicalizeSemanticType(target, lengths);
    const from = canonicalizeSemanticType(source, lengths);
    const fromValue = from.kind === SemanticTypeKind.Reference
        ? canonicalizeSemanticType(from.target, lengths) : from;
    if (to.kind === SemanticTypeKind.Fixed && fromValue.kind === SemanticTypeKind.Fixed)
        return to.precision! >= fromValue.precision!;
    if (to.kind === SemanticTypeKind.Float && fromValue.kind === SemanticTypeKind.Float)
        return to.precision! >= fromValue.precision!;
    if (to.kind === SemanticTypeKind.Bit && fromValue.kind === SemanticTypeKind.Bit)
        return true;
    // RTOS-UH total assignment of arrays: preserve rank, extents and element
    // types. No implicit conversion of distinct element types.
    if (to.kind === SemanticTypeKind.Array || from.kind === SemanticTypeKind.Array) {
        return to.kind === SemanticTypeKind.Array && from.kind === SemanticTypeKind.Array
            && semanticTypeEquals(to, from, lengths);
    }
    return isValueTransferCompatible(target, source, lengths);
}

function isSimpleValueType(type: SemanticType): boolean {
    return type.kind === SemanticTypeKind.Fixed || type.kind === SemanticTypeKind.Float
        || type.kind === SemanticTypeKind.Bit || type.kind === SemanticTypeKind.Character
        || type.kind === SemanticTypeKind.Clock || type.kind === SemanticTypeKind.Duration;
}

/** NIL is compatible with reference destinations, but not with scalar types. */
export function isNilAssignableTo(type: SemanticType): boolean {
    return type.kind === SemanticTypeKind.Reference
        || type.kind === SemanticTypeKind.VoidReference;
}

/**
 * A signature with unresolved types cannot yet be compared as a complete
 * interface. Leave its primary unknown-type diagnostic to the resolver
 * rather than producing a misleading secondary SPC/PROC mismatch.
 */
export function isProcedureSignatureResolved(signature: ProcedureType): boolean {
    return signature.parameters.every(parameter => parameter.type !== undefined
        && isTypeResolved(parameter.type))
        && (!signature.hasResult || (signature.resultType !== undefined
            && isTypeResolved(signature.resultType)));
}

function isTypeResolved(type: SemanticType): boolean {
    switch (type.kind) {
        case SemanticTypeKind.Array:
        case SemanticTypeKind.VirtualArray:
            return isTypeResolved(type.elementType);
        case SemanticTypeKind.Struct:
            return type.components.every(component => isTypeResolved(component.type));
        case SemanticTypeKind.Reference:
            return isTypeResolved(type.target);
        case SemanticTypeKind.Procedure:
            return isProcedureSignatureResolved(type);
        default:
            return true;
    }
}

/** Explicit alias to make signature checks easy to locate in the call sites. */
export function procedureSignaturesEqual(
    specification: ProcedureType,
    definition: ProcedureType,
    lengths: SimpleTypeLengths = RTOS_UH_DEFAULT_TYPE_LENGTHS
): boolean {
    return semanticTypeEquals(specification, definition, lengths);
}

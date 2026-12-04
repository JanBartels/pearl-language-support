// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceValue } from '../core/sourceValue';

import type { TypeSymbol } from './symbol';


export enum SemanticTypeKind {
    Fixed,
    Float,
    Bit,
    Character,
    Clock,
    Duration,
    Sema,
    Bolt,
    Dation,
    Interrupt,
    Array,
    VirtualArray,
    Struct,
    Reference,
    Named,
    VoidReference,
    Task,
    Procedure,
}


export interface FixedType {

    readonly kind: SemanticTypeKind.Fixed;

    readonly precision: number | undefined;
}


export interface FloatType {

    readonly kind: SemanticTypeKind.Float;

    readonly precision: number | undefined;
}


export interface BitType {

    readonly kind: SemanticTypeKind.Bit;

    readonly length: number | undefined;
}


export interface CharacterType {

    readonly kind: SemanticTypeKind.Character;

    readonly length: number | undefined;
}


export interface ClockType {

    readonly kind: SemanticTypeKind.Clock;
}


export interface DurationType {

    readonly kind: SemanticTypeKind.Duration;
}


export interface SemaType {

    readonly kind: SemanticTypeKind.Sema;
}


export interface BoltType {

    readonly kind: SemanticTypeKind.Bolt;
}



export type DationDirection = 'IN' | 'OUT' | 'INOUT';

export type DationClass = 'ALPHIC' | 'BASIC' | 'ALL';


export interface DationType {

    readonly kind: SemanticTypeKind.Dation;

    /** Undefined means no direction restriction (e.g. ENTRY(DATION ALPHIC IDENT)). */
    readonly direction: DationDirection | undefined;

    readonly dationClass: DationClass;
}


export interface InterruptType {

    readonly kind: SemanticTypeKind.Interrupt;
}


export interface ArrayType {

    readonly kind: SemanticTypeKind.Array;

    readonly elementType: SemanticType;

    readonly dimensions: readonly ArrayDimension[];
}


export interface ArrayDimension {

    readonly lowerBound: bigint;

    readonly upperBound: bigint;
}


export interface VirtualArrayType {

    readonly kind: SemanticTypeKind.VirtualArray;

    readonly elementType: SemanticType;

    readonly rank: number;
}


export interface StructType {

    readonly kind: SemanticTypeKind.Struct;

    /** Expanded STRUCT declaration identity, independent of aliases and layout.
     * Absent only for synthetic types without a source declaration. */
    readonly origin?: SourceValue<string>;

    readonly components: readonly StructComponentType[];
}


export interface StructComponentType {

    readonly name: SourceValue<string>;

    readonly type: SemanticType;
}


export interface TaskType {
    readonly kind: SemanticTypeKind.Task;
}

/** Signature of a procedure or a procedure-reference target. */
export interface ProcedureParameterType {
    readonly type: SemanticType | undefined;
    readonly byIdentification: boolean;
    /** INV on the formal parameter itself; independent of REF INV on its target. */
    readonly assignmentProtected: boolean;
}

export interface ProcedureType {
    readonly kind: SemanticTypeKind.Procedure;
    readonly parameters: readonly ProcedureParameterType[];
    readonly hasResult: boolean;
    readonly resultType: SemanticType | undefined;
    /** RTOS-UH ENTRY_C / PROC_C use a different calling convention. */
    readonly callingConvention: 'PEARL' | 'C';
}

export interface ReferenceType {

    readonly kind: SemanticTypeKind.Reference;

    readonly target: SemanticType;

    /** INV on the target (REF INV T), independent of INV on the reference variable. */
    readonly targetInvariant: boolean;
}


export interface NamedType {

    readonly kind: SemanticTypeKind.Named;

    readonly symbol: TypeSymbol;
}


export interface VoidReferenceType {

    readonly kind: SemanticTypeKind.VoidReference;

    /** Even an untyped REF STRUCT[] preserves the target's INV protection. */
    readonly targetInvariant: boolean;
}


export type SemanticType =
    | FixedType
    | FloatType
    | BitType
    | CharacterType
    | ClockType
    | DurationType
    | SemaType
    | BoltType
    | DationType
    | InterruptType
    | ArrayType
    | VirtualArrayType
    | StructType
    | ReferenceType
    | NamedType
    | VoidReferenceType
    | TaskType
    | ProcedureType
    ;

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { SemanticTypeKind } from '../semanticType';
import type { BuiltinDefinition, BuiltinParameter, BuiltinTypePattern } from './builtinSignature';

const f23f55: BuiltinTypePattern = { kind: 'float', precisions: [23, 55], variable: 'F' };
const fixed15: BuiltinTypePattern = { kind: 'fixed', precisions: [15] };
const fixed31: BuiltinTypePattern = { kind: 'fixed', precisions: [31] };
const fixedEither: BuiltinTypePattern = { kind: 'fixed', precisions: [15, 31] };
const charAny: BuiltinTypePattern = { kind: 'character' };
const dation: BuiltinTypePattern = { kind: 'dation' };
const any: BuiltinTypePattern = { kind: 'any' };
const clock: BuiltinTypePattern = { kind: 'exact', type: { kind: SemanticTypeKind.Clock } };
// Only synthetic names receive a display alias. Documented interface names
// (including anf/end for string routines) retain their original spelling.
const displayNames: Readonly<Record<string, string>> = {
    Wert: 'Value', Farbe: 'Color', Objekt: 'Object', Zeiger: 'Pointer', Versatz: 'Offset'
};
const p = (name: string, type: BuiltinTypePattern, byIdentification = false): BuiltinParameter => {
    const displayName = displayNames[name];
    return { name, type, byIdentification, ...(displayName ? { displayName } : {}) };
};
const returns = (type: BuiltinTypePattern) => ({ kind: 'type' as const, type });
const sameArg = (index: number) => ({ kind: 'argument' as const, index });
const function1 = (name: string, description: string, source: string,
    availability: BuiltinDefinition['availability'] = 'standard'): BuiltinDefinition => ({
    name, description, source, category: 'function', availability,
    signatures: [{ parameters: [p('Wert', f23f55)], result: sameArg(0) }]
});
const procedure = (name: string, description: string, source: string,
    parameters: readonly BuiltinParameter[], repeatedParameter?: BuiltinParameter): BuiltinDefinition => ({
    name, description, source, category: 'procedure', availability: 'standard',
    signatures: [{ parameters, ...(repeatedParameter !== undefined ? { repeatedParameter } : {}) }]
});
const stringFunction = (name: string, description: string,
    parameters: readonly BuiltinParameter[], result: BuiltinTypePattern): BuiltinDefinition => ({
    name, description, category: 'function', availability: 'optional', source: 'RTOS-UH 5.7.17',
    signatures: [{ parameters, result: returns(result) }]
});

/**
 * Only routines known *implicitly* to the RTOS-UH PEARL90 compiler belong here.
 * Explicitly specified library ENTRYs (e.g. DATE, ASSIGN, RANF) do not.
 * The availability flag describes system dependencies, not PEARL syntax.
 * See RTOS-UH manual, sections 5.7.1-5.7.17.
 */
export const RTOS_UH_BUILTINS: readonly BuiltinDefinition[] = [
    ...['ACOS', 'ASIN', 'ATAN', 'COS', 'EXP', 'LD', 'LG', 'LN', 'PI', 'SIN', 'SQRT', 'TAN']
        .map(name => function1(name, 'Mathematical function. The result has the same FLOAT precision as the argument.', 'RTOS-UH 5.7.1')),
    ...['ATANH', 'COSH', 'EXPM1', 'INT', 'INTRZ', 'LNP1', 'NEG', 'SINH', 'TANH', 'TENTOX', 'TWOTOX']
        .map(name => function1(name, 'Floating-point function.', 'RTOS-UH 5.7.1', 'fpu')),
    {
        name: 'ST', category: 'function', availability: 'standard',
        source: 'RTOS-UH 5.7.2', description: 'Returns the status of a dation.',
        signatures: [{ parameters: [p('Station', dation)], result: returns(fixed15) }]
    },
    ...['SETPIX', 'GETPIX'].map(name => procedure(name, 'Basic graphics pixel operation.', 'RTOS-UH 5.7.3',
        [p('X', fixed15), p('Y', fixed15), p('Farbe', fixed15, name === 'GETPIX')])),
    procedure('LINE', 'Draws a line.', 'RTOS-UH 5.7.3',
        [p('X1', fixed15), p('Y1', fixed15), p('X2', fixed15), p('Y2', fixed15), p('Farbe', fixed15)]),
    ...['REWIND', 'SYNC', 'APPEND'].map(name => procedure(name, 'File dation operation.',
        'RTOS-UH 5.7.4', [p('Station', dation)])),
    procedure('SEEK', 'Sets the file position.', 'RTOS-UH 5.7.4',
        [p('Station', dation), p('Position', fixed31)]),
    procedure('SAVEP', 'Stores the current file position.', 'RTOS-UH 5.7.4',
        [p('Station', dation), p('Position', fixed31, true)]),
    procedure('READ', 'Compatibility routine for binary input.', 'RTOS-UH 5.7.5',
        [p('Station', dation), p('Objekt', any, true)], p('Objekt', any, true)),
    procedure('WRITE', 'Compatibility routine for binary output.', 'RTOS-UH 5.7.5',
        [p('Station', dation), p('Objekt', any)], p('Objekt', any)),
    {
        name: 'NOW', category: 'value', availability: 'standard',
        source: 'RTOS-UH 5.7.7', description: 'Current time, without a function call.',
        signatures: [{ parameters: [], result: returns(clock) }]
    },
    procedure('REFADD', 'Performs reference arithmetic.', 'RTOS-UH 5.7.9',
        [p('Zeiger', { kind: 'reference' }, true), p('Versatz', fixedEither)]),
    // Virtual, implementation-oriented type signatures for the PEARL90 compiler.
    // These are NOT valid SPC declarations for PEARL90: the runtime library uses
    // a special calling convention (RTOS-UH 5.7.17, cf. 8.4 and 8.6).
    // The IDENT annotations in the handbook's informational PEARL80 signatures
    // do not describe the actual PEARL90 argument acceptance.
    // The successful RTOS-UH HTTP server listing confirms FIXED(31) indices
    // for MID, INSTR and KON. Apply the same index pattern provisionally to
    // INSER and CMPW; their FIXED(31) acceptance still needs compiler probes.
    stringFunction('BEG', 'Returns the position of the first non-space character in a string.', [p('string', charAny)], fixed15),
    stringFunction('INSTR', 'Searches for a substring.', [
        p('string1', charAny), p('anf1', fixedEither), p('end1', fixedEither),
        p('string2', charAny), p('anf2', fixedEither), p('end2', fixedEither)
    ], fixed15),
    stringFunction('LEN', 'Returns the position of the last non-space character in a string.', [p('string', charAny)], fixed15),
    stringFunction('MID', 'Extracts a substring.',
        [p('string', charAny), p('anf', fixedEither), p('end', fixedEither)], charAny),
    stringFunction('KON', 'Concatenates substrings.', [
        p('string1', charAny), p('anf1', fixedEither), p('end1', fixedEither),
        p('string2', charAny), p('anf2', fixedEither), p('end2', fixedEither)
    ], charAny),
    stringFunction('INSER', 'Inserts a substring.', [
        p('string1', charAny), p('anf1', fixedEither), p('end1', fixedEither),
        p('string2', charAny), p('anf2', fixedEither), p('end2', fixedEither)
    ], charAny),
    stringFunction('CMPW', 'Compares strings using wildcards.', [
        p('string1', charAny), p('anf1', fixedEither), p('end1', fixedEither),
        p('string2', charAny), p('anf2', fixedEither), p('end2', fixedEither)
    ], fixed15),
];

const catalog = new Map(RTOS_UH_BUILTINS.map(definition => [definition.name, definition]));

/** Lookup never fabricates a SourceValue: intrinsic names have no declaration site. */
export function lookupBuiltin(name: string): BuiltinDefinition | undefined {
    // RTOS-UH 5.1.2: identifiers are case-sensitive.  An intrinsic named
    // PI must not capture a user identifier Pi (or pi) when it is not in scope.
    return catalog.get(name);
}

export function getBuiltinCatalog(): ReadonlyMap<string, BuiltinDefinition> {
    return catalog;
}

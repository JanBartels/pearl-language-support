// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { formatSemanticType, formatProcedureParameter } from './semanticTypeDocumentation';
import type { BuiltinDefinition, BuiltinParameter, BuiltinSignature, BuiltinTypePattern } from '../semantic/builtins/builtinSignature';
import type { CallSignatureInformation } from '../semantic/callSignatureInformation';

/** Shared presentation for Signature Help and Hover; no symbol or scope lookup. */
export interface FormattedCallSignature {
    readonly label: string;
    readonly parameterRanges: readonly (readonly [number, number])[];
    readonly repeatedParameter: boolean;
}

export function formatCallSignature(info: CallSignatureInformation): FormattedCallSignature {
    if (info.kind === 'builtin') {
        return formatBuiltinCallSignature(info.builtin, info.signature, info.name);
    }
    const parameters = info.parameters.map(parameter =>
        formatProcedureParameter(parameter, parameter.name?.value));
    let result = '';
    if (info.procedureType.hasResult) {
        result = ` RETURNS(${info.procedureType.resultType
            ? formatSemanticType(info.procedureType.resultType) : '?'})`;
    }
    return formatParameterList(info.name, parameters, result, false);
}

/** A value builtin is not a parameterless function. */
export function formatBuiltinCallSignature(
    builtin: BuiltinDefinition, signature: BuiltinSignature, name = builtin.name
): FormattedCallSignature {
    if (builtin.category === 'value') {
        return {
            label: `${name}: ${formatBuiltinPattern(signature.result?.kind === 'type'
                ? signature.result.type : { kind: 'any' })}`,
            parameterRanges: [], repeatedParameter: false
        };
    }
    const parameters = signature.parameters.map(formatBuiltinParameter);
    if (signature.repeatedParameter) {
        parameters.push(`${formatBuiltinParameter(signature.repeatedParameter)}...`);
    }
    const value = signature.result;
    const result = value ? ` RETURNS(${value.kind === 'argument'
        ? `type of ${signature.parameters[value.index]
            ? builtinParameterName(signature.parameters[value.index]!) : 'argument'}`
        : formatBuiltinPattern(value.type)})` : '';
    return formatParameterList(name, parameters, result, signature.repeatedParameter !== undefined);
}

function formatParameterList(
    name: string, parameters: readonly string[], result: string, repeatedParameter: boolean
): FormattedCallSignature {
    let label = `${name}(`;
    const parameterRanges: Array<readonly [number, number]> = [];
    parameters.forEach((parameter, index) => {
        if (index) label += ', ';
        const start = label.length;
        label += parameter;
        parameterRanges.push([start, label.length]);
    });
    label += `)${result}`;
    return { label, parameterRanges, repeatedParameter };
}

export function formatCallSignatures(signatures: readonly CallSignatureInformation[] | undefined): string | undefined {
    return signatures?.length
        ? signatures.map(signature => formatCallSignature(signature).label).join(' | ')
        : undefined;
}

function formatBuiltinParameter(parameter: BuiltinParameter): string {
    return `${builtinParameterName(parameter)} ${formatBuiltinPattern(parameter.type)}`
        + (parameter.byIdentification ? ' IDENT' : '');
}

function builtinParameterName(parameter: BuiltinParameter): string {
    return parameter.displayName ?? parameter.name;
}

export function formatBuiltinSignature(builtin: BuiltinDefinition, signature: BuiltinSignature): string {
    return formatBuiltinCallSignature(builtin, signature).label;
}

export function formatBuiltinPattern(pattern: BuiltinTypePattern): string {
    switch (pattern.kind) {
        case 'any': return 'ANY';
        case 'reference': return 'REF (any type)';
        case 'dation': return 'DATION';
        case 'character': return pattern.length === undefined ? 'CHAR(*)' : `CHAR(${pattern.length})`;
        case 'fixed': return `FIXED(${pattern.precisions.join('|')})`;
        case 'float': return `FLOAT(${pattern.precisions.join('|')})`;
        case 'exact': return formatSemanticType(pattern.type);
    }
}

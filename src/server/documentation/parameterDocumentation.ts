// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { appendCodeField } from './markdownUtils';

export const identificationDocumentation =
    '# IDENT\n\nPasses an argument by identification rather than by value.';
export const parameterProtectionDocumentation =
    '# INV\n\nThe parameter is protected against assignments.';

/** Shared presentation of semantic and syntax-only parameter attributes. */
export function appendParameterAttributes(documentation: string, byIdentification: boolean,
    assignmentProtected: boolean): string {
    const result = `${documentation.trimEnd()}\n\n**Passing mode:** ${byIdentification ? 'by identification (IDENT)' : 'by value'}`;
    return assignmentProtected ? appendCodeField(result, 'Assignment protection', 'INV') : result;
}

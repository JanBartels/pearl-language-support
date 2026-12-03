// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { BuiltinDefinition } from '../semantic/builtins/builtinSignature';
import { formatBuiltinSignature } from './callSignatureFormatting';
import { appendCodeField, md } from './markdownUtils';

/** Shared builtin Hover; the source reference remains internal catalog metadata. */
export function builtinDocumentation(builtin: BuiltinDefinition): string {
    let result = md`# ${builtin.name}

**Symbol:** RTOS-UH built-in ${builtin.category}

` + builtin.description;
    const signatures = builtin.signatures.map(signature => formatBuiltinSignature(builtin, signature));
    if (signatures.length) {
        result = appendCodeField(result, builtin.category === 'value' ? 'Declaration' : 'Signature',
            signatures.join(' | '));
    }
    if (builtin.availability === 'fpu') result += '\n\nRequires FPU mode.';
    if (builtin.availability === 'optional') result += '\n\nOptional RTOS-UH routine.';
    return result;
}

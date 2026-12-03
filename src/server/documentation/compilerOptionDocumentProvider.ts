// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { CompilerOption } from '../lexer';
import { inlineCode } from './markdownUtils';

export class CompilerOptionDocumentationProvider {
    static getDocumentation(option: CompilerOption): string {
        const sign = option.mode ? '+' : '-';
        const letter = option.option.charAt(0);
        const toggle = option.mode ? 'Enables' : 'Disables';
        let description: string | undefined;
        switch (letter) {
            case 'L': description = `${toggle} the compiler listing.`; break;
            case 'P': description = `${toggle} the generated-code listing.`; break;
            case 'M':
                description = option.mode
                    ? 'Enables line marking. Without `MODE=NOLSTOP;`, line marking may significantly slow execution. '
                        + 'NOLSTOP reduces the overhead but disables stopping at individual lines during tracing.'
                    : 'Disables line marking.';
                break;
            case 'N': if (option.mode) description = 'Inserts a page break in the compiler listing.'; break;
            case 'T': description = `${toggle} index, selector and parameter checks.`; break;
            case 'G':
                if (option.mode) description = 'Creates a loader-visible procedure entry for EPROM or boot libraries.\n\n'
                    + 'Place `/*+G*/` immediately after `PROC` or `PROCEDURE`, before the first TASK of the module.\n\n'
                    + 'This option is independent of `GLOBAL` and does not make the procedure global in PEARL.';
                break;
            case 'S': description = `${toggle} procedure parameter structure analysis.`; break;
            case 'R':
                description = 'Specifies the procedure workspace reservation in hexadecimal.';
                break;
            case 'F': if (option.mode) description = 'Clears the constant pool.'; break;
            case 'D': if (option.mode) description = 'Sets the default priority.'; break;
        }
        if (!description) return `# Unknown compiler option\n\n${inlineCode(sign + option.option)}`;
        const title = `# Compiler option ${sign}${letter}`;
        return [title, ...(option.option.length > 1 ? [`**Option:** ${inlineCode(sign + option.option)}`] : []), description].join('\n\n');
    }
}

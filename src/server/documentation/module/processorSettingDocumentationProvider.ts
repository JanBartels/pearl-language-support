// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { AstLookupResult } from '../../ast/astLookupResult';
import { ProcessorSettingNode } from '../../ast/module/processorSettingNode';
import { DocumentationProvider } from '../documentationProvider';
import { md } from '../markdownUtils';

const OPTIONS = md`
**RTOS-UH target processors:**

| Syntax | Description |
| --- | --- |
| \`P=68000;\` | 68000-compatible code; RTOS-UH floating-point format |
| \`P=68020;\` | MC68020; RTOS-UH floating-point format |
| \`P=68040;\`, \`P=68040(n);\` | MC68040; n = 3 to 8 FPU registers |
| \`P=68060;\`, \`P=68060(n);\` | MC68060; n = 3 to 8 FPU registers |
| \`P=68881;\`, \`P=68881(n);\` | MC68881/2; n = 1 to 8, default 1 |
| \`P=MPC603;\`, \`P=MPC604;\` | PowerPC 603/604 without FPU |
| \`P=MPC603+(n);\`, \`P=MPC604+(n);\` | PowerPC with FPU; n = 0 to 32 |
| \`P=MPC603+FPU(n);\`, \`P=MPC604+FPU(n);\` | PowerPC with FPU; n = 0 to 32 |
| \`P=MPC405;\` | IBM PowerPC 405; with processor workaround |

The target processor determines the instruction set, floating-point format
and FPU context saved during task switches. Avoid linking modules with
different \`P\` settings.

`;

export class ProcessorSettingDocumentationProvider extends DocumentationProvider<ProcessorSettingNode> {
    override getDocumentation(node: ProcessorSettingNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.keyword) {
            return md`# P — Target processor

Selects the target processor before \`MODULE\`.

` + '\n\n' + OPTIONS;
        }
        if (lookup.element === node.processor) {
            const processor = node.processor.value;
            const descriptions: Record<string, string> = {
                '68000': '68000-compatible mode with RTOS-UH floating-point format.',
                '68020': 'MC68020 instruction set; RTOS-UH floating-point format.',
                '68040': 'MC68040 with native FPU operations and adapted mathematical routines.',
                '68060': 'MC68060; avoids instructions requiring emulation.',
                '68881': 'MC68881/2 FPU; one FPU register is saved by default.',
                'MPC603': 'PowerPC 603; the FPU is not used without an FPU parameter.',
                'MPC604': 'PowerPC 604; the FPU is not used without an FPU parameter.', 
                'MPC405': 'PowerPC 405 with a workaround for the lwarx/stwarx processor erratum.'
            };
            return md`# Target processor ${processor}

${descriptions[processor] ?? 'Unknown target processor.'}
`;
        }
        if (lookup.element === node.plusOperator || lookup.element === node.fpuKeyword
            || lookup.element === node.registerCount) {
            const processor = node.processor.value;
            const range = (processor === 'MPC603' || processor === 'MPC604')
                ? '0 to 32 (0 disables the FPU; the compiler may increase the count as needed)'
                : processor === '68881'
                    ? '1 to 8 (default 1)'
                    : '3 to 8 for 68040 and 68060';
            return md`# FPU registers / task context

\`n\` specifies the FPU registers to preserve during task switches.

**Range for ${processor}:** ${range}.
`;
        }
        return undefined;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import {
    PreprocessorConditionalLookupResult,
    PreprocessorDirectiveKind
} from '../preproc/preprocessorConditionalLookupResult';
import { conditionalEvaluationDocumentation } from './conditionalEvaluationDocumentation';
import { pearlCode } from './markdownUtils';

export class PreprocessorConditionalBlockDocumentationProvider {
    static getDocumentation(result: PreprocessorConditionalLookupResult): string {
        const {block, directive: kind} = result;
        const directive = block.ifdef ? '#ifdef' : '#ifndef';
        const opening = pearlCode(`${directive} ${block.macro}`);
        const evaluation = conditionalEvaluationDocumentation(block.conditionSatisfied);
        const definition = block.macroDefinition;
        const macro = definition
            ? pearlCode(`#define ${definition.name}${definition.replacement === null ? '' : ' ' + definition.replacement}`)
            : 'Macro is not defined.';
        switch (kind) {
            case PreprocessorDirectiveKind.Ifdef:
            case PreprocessorDirectiveKind.Ifndef:
                return [`# ${directive}`, opening, evaluation, macro].join('\n\n');
            case PreprocessorDirectiveKind.Else:
                return ['# #else', 'Corresponds to:', opening, evaluation, macro].join('\n\n');
            case PreprocessorDirectiveKind.Endif:
                return ['# #endif', 'Closes:', opening, evaluation,
                    block.elseLocation ? 'The block contains an `#else` branch.' : 'The block has no `#else` branch.',
                    macro].join('\n\n');
        }
    }
}

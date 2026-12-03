// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { CompilerControlLookupResult } from '../preproc/compilerControlLookup';
import { conditionalEvaluationDocumentation } from './conditionalEvaluationDocumentation';

import { pearlCode } from './markdownUtils';

export class CompilerControlDocumentationProvider {
    static getDocumentation({control, directive}: CompilerControlLookupResult): string {
        const {opening} = control;
        if (control.kind === 'switched-comment') {
            const {result} = control;
            const explanation = (() => {
                switch (result.kind) {
                    case 'evaluated': return conditionalEvaluationDocumentation(result.active);
                    case 'unknown': return 'Switch is not defined.';
                    case 'not-constant': return 'Switch is not a named constant.';
                    case 'unsupported-type': return 'Switch must have a supported 16-bit constant type.';
                    case 'deferred': return 'Switch value is unavailable.';
                }
            })();
            return ['# Switched comment', pearlCode(opening.text), explanation,
                result.active ? 'The rest of the line is active.' : 'The rest of the line is inactive.'].join('\n\n');
        }
        const {result} = control;
        const evaluation = result.kind === 'evaluated' ? conditionalEvaluationDocumentation(result.active)
            : result.kind === 'skipped' ? 'Condition not evaluated (enclosing branch is inactive).'
                : 'Condition could not be evaluated. The first branch is treated as active.';
        const heading = directive === 'else' ? '# #ELSE' : directive === 'fin' ? '# #FIN' : `# ${opening.keyword}`;
        const branch = directive === 'else' ? `The ELSE branch is ${result.kind !== 'skipped' && !result.active ? 'active' : 'inactive'}.`
            : directive === 'fin' ? (control.elseDirective ? 'The block contains an `#ELSE` branch.' : 'The block has no `#ELSE` branch.')
                : `The first branch is ${result.active ? 'active' : 'inactive'}.`;
        return [heading, ...(directive === 'else' ? ['Corresponds to:'] : directive === 'fin' ? ['Closes:'] : []),
            pearlCode(opening.text), evaluation, branch,
            ...(!control.finDirective ? ['The block has no closing `#FIN`.'] : [])].join('\n\n');
    }
}

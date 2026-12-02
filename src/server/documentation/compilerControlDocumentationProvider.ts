// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { CompilerControlLookupResult } from '../preproc/compilerControlLookup';
import { conditionalEvaluationDocumentation } from './conditionalEvaluationDocumentation';

function pearlCode(text: string): string {
    // Even malformed inactive input may contain arbitrary backticks.
    let length = 3;
    for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
    const fence = '`'.repeat(length);
    return `${fence}pearl\n${text}\n${fence}`;
}

export class CompilerControlDocumentationProvider {
    static getDocumentation({control, directive}: CompilerControlLookupResult): string {
        const {opening} = control;
        if (control.kind === 'switched-comment') {
            const {result} = control;
            const explanation = (() => {
                switch (result.kind) {
                    case 'evaluated': return conditionalEvaluationDocumentation(result.active);
                    case 'unknown': return 'Schalter nicht definiert.';
                    case 'not-constant': return 'Schalter ist keine benannte Konstante.';
                    case 'unsupported-type': return 'Schalter besitzt keinen unterstützten 16-Bit-Konstantentyp.';
                    case 'deferred': return 'Schalterkonstante noch nicht auswertbar.';
                }
            })();
            return ['# Schaltbarer Kommentar', pearlCode(opening.text), explanation,
                result.active ? 'Der Zeilenrest ist aktiv.' : 'Der Zeilenrest ist inaktiv.'].join('\n\n');
        }
        const {result} = control;
        const evaluation = result.kind === 'evaluated' ? conditionalEvaluationDocumentation(result.active)
            : result.kind === 'skipped' ? 'Bedingung nicht ausgewertet (übergeordneter Zweig inaktiv).'
                : 'Bedingung konnte nicht ausgewertet werden (Fehler). Der erste Zweig bleibt zur Fehlererholung aktiv.';
        const heading = directive === 'else' ? '# #ELSE' : directive === 'fin' ? '# #FIN' : `# ${opening.keyword}`;
        const branch = directive === 'else' ? `Der ELSE-Zweig ist ${result.kind !== 'skipped' && !result.active ? 'aktiv' : 'inaktiv'}.`
            : directive === 'fin' ? (control.elseDirective ? 'Der Block enthält einen `#ELSE`-Zweig.' : 'Der Block besitzt keinen `#ELSE`-Zweig.')
                : `Der erste Zweig ist ${result.active ? 'aktiv' : 'inaktiv'}.`;
        return [heading, ...(directive === 'else' ? ['Gehört zu'] : directive === 'fin' ? ['Schließt'] : []),
            pearlCode(opening.text), evaluation, branch,
            ...(!control.finDirective ? ['Der Block ist nicht durch `#FIN` abgeschlossen.'] : [])].join('\n\n');
    }
}

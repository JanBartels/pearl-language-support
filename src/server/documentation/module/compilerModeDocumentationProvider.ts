// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { CompilerModeNode } from '../../ast/module/compilerModeNode';
import { AstLookupResult } from '../../ast/astLookupResult';
import { DocumentationProvider } from '../documentationProvider';

export class CompilerModeDocumentationProvider
    extends DocumentationProvider<CompilerModeNode> {

    override getDocumentation(
        node: CompilerModeNode,
        lookup: AstLookupResult
    ): string | undefined {
        if (lookup.element === node.keyword) {
            return '# MODE — modulglobale Compilereinstellung\n\n'
                + 'Schreibweise: `MODE=<Name>[,<Name>...];` vor `MODULE`.\n\n'
                + '**Mögliche Modi:** `CLOCK50`, `FULLCC`, `NOLSTOP`, `PAD`, `NOPAD` und '
                + '`DEBUG`.\n\n'
                + 'Zu `MODE=DEBUG;` gehört `MODEND DEBUG;` am Modulende. '
                + 'Mehrere `MODE`-Anweisungen sind zulässig; `PAD` und `NOPAD` wirken in Quelltextreihenfolge.';
        }

        const mode = node.modes.find(mode => lookup.element === mode);
        if (!mode) return undefined;

        switch (mode.value) {
            case 'DEBUG':
                return '# DEBUG\n\n'
                    + '`MODE=DEBUG;` fordert beim RTOS-UH-Compiler Debug-Informationen an. '
                    + 'Das Modul muss mit `MODEND DEBUG;` abgeschlossen werden, '
                    + 'damit die Debug-Informationen an den erzeugten Code angehängt werden. ';

            case 'CLOCK50':
                return '# CLOCK50\n\n'
                    + '`MODE=CLOCK50;` verwendet für CLOCK und DURATION die RTOS-UH-Zeitauflösung '
                    + 'von 50 us anstelle der normalen 1 ms.';

            case 'FULLCC':
                return '# FULLCC\n\n'
                    + '`MODE=FULLCC;` aktiviert den vollständigen Vergleich unterschiedlich langer '
                    + 'CHAR-Werte. Der kürzere Wert wird dazu mit Leerzeichen auf die Länge des längeren '
                    + 'Wertes erweitert.';

            case 'NOLSTOP':
                return '# NOLSTOP\n\n'
                    + '`MODE=NOLSTOP;` verwendet bei eingeschalteter Markierungsoption `/*+M*/` die '
                    + 'schnellere RTOS-UH-Zeilenmarkierung. Dadurch sinkt der Laufzeitaufwand deutlich, '
                    + 'der Zeilenstop beim Tracen ist dann jedoch nicht möglich.';

            case 'PAD':
                return '# PAD\n\n'
                    + '`MODE=PAD;` aktiviert zusätzliches Padding innerhalb von STRUCT-Werten. '
                    + 'FLOAT- und STRUCT-Komponenten werden dabei auf durch 4 teilbare relative Ablagen '
                    + 'ausgerichtet.';

            case 'NOPAD':
                return '# NOPAD\n\n'
                    + '`MODE=NOPAD;` schaltet das zusätzliche Padding innerhalb von STRUCT-Werten aus. '
                    + 'Die allgemeine Ausrichtung von FLOAT- und STRUCT-Objekten auf durch 4 teilbare '
                    + 'Adressen bleibt davon unberührt.';

            default:
                return '# Unbekannter Compilermodus\n\n`MODE=' + mode.value + ';`';
        }
    }
}

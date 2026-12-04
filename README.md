# PEARL Language Support

PEARL Language Support ist eine Visual Studio Code Extension, die grundlegende Unterstützung für die Programmiersprache PEARL bietet.
Die Erweiterung liefert Syntax-Highlighting, Sprachdefinitionen sowie Integration eines Language Servers.

## Features

- Syntax-Highlighting für `.p` / `.P` Dateien
- Sprachkonfiguration (Keywords, Kommentare etc.)
- Integration eines Language Servers auf Basis von `vscode-languageserver`
- Automatische Aktivierung bei PEARL-Dateien

## Installation

### Aus VSIX (empfohlen für GPL-Projekte)

1. Lade die Datei `pearl-language-support-<version>.vsix` herunter
2. Installiere sie über die VS Code Kommandozeile:

code --install-extension pearl-language-support-<version>.vsix

### Aus dem Quellcode

git clone https://github.com/JanBartels/pearl-language-support.git
cd pearl-language-support
npm install

## Verwendung

Sobald du eine Datei mit der Endung `.p` oder `.P` öffnest, aktiviert sich die Extension automatisch.
Der Language Server wird automatisch gestartet und unterstützt grundlegende Sprachfunktionen.

### Syntax- und semantische Hervorhebung

Die Farbgebung orientiert sich an clangd und VS Code Dark+.

| Farbwert | Farbe | Sprachelemente |
|---|---|---|
| ![Blau](https://img.shields.io/badge/-%20-569CD6?style=flat-square) `#569CD6` | Blau | Schlüsselwörter, Datentypen |
| ![Türkis](https://img.shields.io/badge/-%20-4EC9B0?style=flat-square) `#4EC9B0` | Türkis | Benannte Typen |
| ![Hellblau](https://img.shields.io/badge/-%20-9CDCFE?style=flat-square) `#9CDCFE` | Hellblau | Variablen, Parameter, Strukturkomponenten |
| ![Hellgelb](https://img.shields.io/badge/-%20-DCDCAA?style=flat-square) `#DCDCAA` | Hellgelb | Prozeduren, Tasks |
| ![Violett](https://img.shields.io/badge/-%20-C586C0?style=flat-square) `#C586C0` | Violett | Makros, Präprozessordirektiven |
| ![Hellgrau](https://img.shields.io/badge/-%20-D4D4D4?style=flat-square) `#D4D4D4` | Hellgrau | Operatoren, Labels |
| ![Hellgrün](https://img.shields.io/badge/-%20-B5CEA8?style=flat-square) `#B5CEA8` | Hellgrün | Zahlen |
| ![Orangebraun](https://img.shields.io/badge/-%20-CE9178?style=flat-square) `#CE9178` | Orangebraun | Zeichenketten |
| ![Dunkelgrün](https://img.shields.io/badge/-%20-6A9955?style=flat-square) `#6A9955` | Gedämpftes Grün | Kommentare |

**Zusätzliche Darstellungsstile:**

- *Kursiv:* Zuweisungsgeschützte Symbole und Zugriffe (`INV`).
- Abgeschwächt: Unbenutzte Symbole, Makros und inaktiver Präprozessorcode.

Die Farbgebung kann über die VS-Code-Einstellungen angepasst werden.

### Hover-Dokumentation und Signature Help

Wenn du mit der Maus auf einen Bezeichner, ein Schlüsselwort, einen Operator oder eine Präprozessordirektive zeigst, erhältst du kontextbezogene Informationen in englischer Sprache. Der Hover zeigt je nach Sprachelement den Typ, die Signatur, den ausgewerteten Konstantenwert, den Initialwert oder andere relevante Eigenschaften an. Quelltextnamen, Literale und Makroersetzungen bleiben unverändert.

- Bei einem Aufruf oder einer Operatoranwendung wird die tatsächlich gebundene Signatur verwendet, sofern sie bekannt ist. Signature Help benutzt dieselbe Signaturformatierung.
- Bei `RETURN` zeigt **Expected result type** den deklarierten Rückgabetyp der umgebenden Funktion bzw. Operatorüberladung, nicht den Typ des RETURN-Ausdrucks.
- Bei `#INCLUDE` und `#include` zeigt **Included file** die tatsächlich aufgelöste Datei im gewählten Include-Kontext an, sofern das Ziel eindeutig bekannt ist.
- Bei bedingter Übersetzung zeigt der Hover das vorhandene Auswertungsresultat und den aktiven Zweig. Bei nicht aufgelösten oder unvollständigen Konstruktionen werden keine semantischen Fakten erfunden.

Die Hover-Ausgaben beschreiben die Sprache und nicht den Entwicklungsstand des Language Servers.

### Diagnosen

Die Problems-Ansicht und die Markierungen im Editor verwenden englische Diagnosemeldungen mit derselben Terminologie wie Hover und Signature Help. Typkonflikte nennen nach Möglichkeit den erwarteten und den tatsächlichen Typ, Aufruffehler den betroffenen Parameter bzw. die Argumentposition. Quelltextnamen und Literale bleiben unverändert. Bei Diagnosen aus mehreren Include-Kontexten bezeichnet **Affected contexts** die betroffenen Kontexte. Die Compilerprüfungen und internen Schweregrade bleiben unverändert. Alle produktiven Diagnosen haben stabile Codes; die publizierten Schweregrade können sich bei bewusst unterdrückten Warnungen mit Unnecessary-Tag zu Hint ändern.

#### Globale Warnungsschalter

Seit V0.5.8 werden ausschließlich die unten beschriebenen Einstellungen verwendet. Frühere Testversionen mit `pearl.warnOnCharTruncation`, `pearl.warnUnusedSymbol` oder `pearl.diagnostics.suppress` müssen ihre Einstellungen manuell umstellen; es gibt keine Aliase. Bei den beiden neuen Schaltern bedeutet `true` Unterdrückung.

Beide booleschen Einstellungen haben den Standardwert `false` (Warnungen sichtbar):

- `pearl.diagnostics.disableCharTruncation`: bei `true` wird `semantic.possible-character-truncation` unterdrückt.
- `pearl.diagnostics.disableUnusedSymbol`: bei `true` wird `semantic.unused-symbol` unterdrückt. Die optische Unused-Kennzeichnung bleibt im eindeutigen oder ausgewählten Kontext erhalten.

Beide Schalter wirken wie zusätzliche dateiunbeschränkte Unterdrückungsregeln im zuständigen Workspace-Ordner bzw. im Einzeldateibetrieb ohne Workspace. Sie lösen keine erneute Analyse aus; der Compiler liefert stets die vollständigen Diagnosen. `false` hebt andere Regeln nicht auf. Unbenutzte Makros und Warnungen über reine Lese- oder Schreibzugriffe sind separat steuerbar.

#### Warnungen gezielt unterdrücken

Über die VS-Code-Projekteinstellungen (`.vscode/settings.json`) lassen sich einzelne Warnungscodes für physische Quelldateien unterdrücken, ohne die Analyse oder die Symbolverwendungsinformationen zu verändern:

```json
{
    "pearl.diagnostics.disable": [
        {
            "files": ["Include/API/**", "Include/Compatibility.INC"],
            "codes": ["semantic.unused-symbol", "preproc.unused-macro"]
        }
    ]
}
```

- `codes` enthält einen oder mehrere exakte Diagnosecodes aus [DIAGNOSTIC_CODES.md](src/server/DIAGNOSTIC_CODES.md). Nur Warnungen sind unterdrückbar; Fehler, Informationen und Hints bleiben sichtbar.
- `files` ist optional. Ohne diese Angabe gilt die Regel für den gesamten zuständigen Workspace-Ordner. Mehrere Regeln und Muster wirken additiv. Eine leere `files`-Liste ist ungültig, nicht gleichbedeutend mit allen Dateien.
- Dateimuster beziehen sich auf den Workspace-Ordner der **physischen Datei**, nicht auf das einbindende Programm. `*` steht für beliebig viele Zeichen innerhalb eines Pfadsegments, `?` für ein Zeichen und `**` als vollständiges Segment für null oder mehr Verzeichnisebenen. Verwende `/` auch unter Windows; die Muster sind groß-/kleinschreibungssensitiv. Absolute Pfade, `.`/`..`, Zeichenklassen und Alternativen in geschweiften Klammern werden nicht unterstützt.
- In Multi-Root-Workspaces zählt der tiefste enthaltende Workspace-Ordner. Dateien außerhalb aller Workspace-Ordner werden nicht durch Projektregeln erfasst. Ohne Workspace sind nur Regeln ohne `files` aus den effektiven ungebundenen Einstellungen wirksam.
- Unbekannte Codes und fehlerhafte Regeln werden im Ausgabekanal **PEARL LSP Debug** gemeldet. Unbekannte Codes werden einzeln ignoriert; ungültige Dateimuster verwerfen die jeweilige Regel vollständig.

Die Änderung der Einstellung allein erfordert keine erneute Compileranalyse. Bei noch nicht geladenen Einstellungen kann die ursprüngliche Warnung kurzzeitig sichtbar sein; die Publikation wird nach dem Laden korrigiert. Bei unterdrückten Unused-Warnungen bleibt die bisherige Abdunkelung im eindeutigen oder ausgewählten Include-Kontext als Hint erhalten; die projektweite Übersicht erhält keine zusätzliche Abdunkelung.

#### Warnungen durch Quelltextkommentare unterdrücken

```pearl
! pearl-lsp: disable-next semantic.unused-symbol
DCL Version CHAR(22)
    INIT ( ''\AEB1BF9504C5\'HTTPServ=4.1.0'\FF\'' );
```

Die Direktiven sind in physischen `!`- und `/* ... */`-Kommentaren möglich:

| Direktive | Geltungsbereich |
| --- | --- |
| `disable` | Ab Kommentarende bis zum passenden `enable` oder Dateiende |
| `enable` | Beendet die lokale Bereichsunterdrückung für den angegebenen Code |
| `disable-next` | Nächste vollständige syntaktische Konstruktion oder einzelne Präprozessordirektive |
| `disable-next-line` | Unmittelbar folgende physische Zeile, auch eine Leer- oder Kommentarzeile |

Mehrere exakte Codes werden durch Kommas getrennt, beispielsweise:

```pearl
! pearl-lsp: disable semantic.unused-symbol, preproc.unused-macro
! ... API-Deklarationen ...
! pearl-lsp: enable semantic.unused-symbol, preproc.unused-macro
```

`disable-next` kann eine mehrzeilige PUT-/GET-Anweisung einschließlich Formatliste oder eine vollständige Block-, TASK- oder PROC-Konstruktion erfassen. Zwischen Kommentar und Ziel dürfen Leerraum und weitere aktive physische Kommentare stehen. Eine einzelne `#IF`-Direktive erfasst nicht den gesamten bedingten Block; `#INCLUDE` erfasst nicht die eingebundene Datei. Bei nicht eindeutig bestimmbaren oder dateiübergreifenden Zielen wird keine andere Konstruktion ersatzweise unterdrückt.

Die Regeln gelten nur in der jeweiligen physischen Datei und aktiven Include-Ausführung. Ein offener Bereich in der einbindenden Datei bleibt nach dem Include bis zum passenden `enable` oder Dateiende wirksam; er gilt nicht in der eingebundenen Datei. Maßgeblich ist der Start der primären Diagnoseposition (nicht eine Zusatzposition). Inaktive, durch Makros erzeugte und geschaltete Kommentare sind keine Unterdrückungsdirektiven. Ein wiederholtes `disable` desselben Codes ist idempotent. `enable` hebt weder Projektregeln noch einzelne `disable-next`-Regeln auf. Unbekannte Codes, ungültige Syntax, fehlende `disable-next`-Ziele und `enable` ohne zugehöriges `disable` werden als LSP-Fehler am Kommentar gemeldet. Fehler sind ebenso wie Informationen und Hints nicht unterdrückbar. Die Unused-Abdunkelung bleibt wie bei Projektregeln erhalten. Eine über mehrere Ausführungen aggregierte Unused-Makro-Warnung wird durch lokale Kommentare nur dann unterdrückt, wenn alle zugehörigen Definitionen abgedeckt sind. Eine fehlende physische Folgezeile bei `disable-next-line` bleibt wirkungslos.

Die [vollständige Codeübersicht](src/server/DIAGNOSTIC_CODES.md) kennzeichnet insbesondere die aktuell erzeugbaren Warnungen.

### Benutzerdefinierte Operatoren (RTOS-UH)

Bei der Überladungsauswahl gilt für die durch Originalcompilerproben untersuchten Typen die erste sichtbare typgleiche Deklaration in der Einführungsreihenfolge des jeweiligen Scopes. Intrinsische Operatoren haben Vorrang. FIXED-Präzisionen werden in die Klassen 1 bis 15 und 16 bis 31 eingeteilt; CHAR und BIT müssen in ihrer Länge übereinstimmen. STRUCT-Aliase teilen die Identität ihres Ursprungstyps, unabhängig deklarierte, layoutgleiche Strukturen dagegen nicht. Unterschiedliche FLOAT-Präzisionen wurden in beiden Richtungen als kompatibel gemessen.

Die Parameterprüfung (z. B. IDENT und INV) erfolgt bei diesen Typmatches nach der Auswahl. Ein unzulässiger Transfer führt nicht zur Wahl einer späteren Überladung. Auch bei einem solchen fehlerhaften Aufruf bleiben Hover, Definition, Referenzen, Document Highlights und Call Hierarchy mit der ausgewählten Deklaration verbunden. Die Aufrufhierarchie kennzeichnet den fehlerhaften Aufrufversuch. Die Deklaration monadischer Plus- und Minusoperatoren wird von RTOS-UH nicht unterstützt.

Die Regeln beruhen auf den vorhandenen Originalcompilerproben; nicht vermessene Typkombinationen und die Priorität zwischen verschachtelten Scopes sind weiterhin vorläufig. Die gewöhnliche PROC-Parameterkompatibilität bleibt davon getrennt.

### Symbolvorkommen hervorheben (Document Highlights)

Wenn du den Cursor auf einen Bezeichner, ein Makro oder einen benutzerdefinierten Operator setzt, hebt der Language Server die semantisch zusammengehörigen Vorkommen in der aktuellen Datei hervor. Du musst dazu weder Text markieren noch eine Referenzsuche starten.

Die Hervorhebung berücksichtigt Gültigkeitsbereiche, einzelne Operatorüberladungen und den ausgewählten Include-Kontext. Anders als „Find All References“ zeigt sie nur Vorkommen im aktuellen Dokument an.

Es werden drei Arten von Hervorhebungen unterschieden:

| Kategorie | Bedeutung | Empfohlene Hintergrundfarbe (Dark+) |
|---|---|---|
| Read | Lesen eines gespeicherten Wertes | Blau (`#0088FF66`) |
| Write | Schreibzugriff | Orange (`#FF880066`) |
| Text | Deklaration, Adress-, Typ-, Dimensions- und Compilerverwendungen sowie sonstige neutrale Vorkommen | Grau (`#88888866`) |

Viele VS-Code-Themes unterscheiden diese Kategorien farblich kaum. Für eine deutlich sichtbare Unterscheidung kannst du die Farben selbst einstellen:

1. Öffne die Befehlspalette mit `Strg+Shift+P`.
2. Suche nach `settings json`.
3. Wähle **Preferences: Open Workspace Settings (JSON)** für die Einstellungen des aktuellen Projekts (`.vscode/settings.json`) oder **Preferences: Open User Settings (JSON)** für deine globalen Benutzereinstellungen.
4. Ergänze die folgenden Einstellungen und speichere mit `Strg+S`:

```json
{
    "editor.occurrencesHighlight": "singleFile",
    "workbench.colorCustomizations": {
        "editor.wordHighlightBackground": "#0088FF66",
        "editor.wordHighlightStrongBackground": "#FF880066",
        "editor.wordHighlightTextBackground": "#88888866"
    }
}
```

Falls `workbench.colorCustomizations` bereits vorhanden ist, füge die drei Farbeinträge in das bestehende Objekt ein, anstatt einen zweiten gleichnamigen Eintrag anzulegen. Andere Einstellungen bleiben erhalten. Die Farben werden normalerweise unmittelbar nach dem Speichern wirksam.

Die Farbwerte sind für ein dunkles Theme vorgesehen. Die letzten beiden Hex-Ziffern (`66`) geben die Deckkraft des Hintergrunds an. Da `workbench.colorCustomizations` sprachübergreifend wirkt, setzt die Extension diese Farben nicht selbst. Workspace-Einstellungen gelten für alle Sprachen im jeweiligen Projekt, Benutzereinstellungen entsprechend global.

**Testbeispiel:**

```pearl
MODULE HighlightTest;
PROBLEM;

Test: PROC;
    DCL Counter FIXED(31);
    DCL Result FIXED(31);

    Counter = 0;
    Counter = Counter + 1;
    Result = Counter;
    Result = SIZEOF(Counter);
END;

MODEND;
```

Setze den Cursor auf `Counter`. Die Deklaration und der Operand von `SIZEOF` sollten grau, die beiden Schreibzugriffe orange und die beiden wertlesenden Zugriffe blau hinterlegt sein. `SIZEOF` benötigt bei dieser Variablen nur die Typinformation, nicht den gespeicherten Wert.

### Aufrufhierarchie (Call Hierarchy)

Setze den Cursor auf eine PROC-/ENTRY-Deklaration, eine TASK-Deklaration oder einen benutzerdefinierten Operator. Auch die gebundenen Vorkommen können als Ausgangspunkt dienen. Wähle im Kontextmenü **Show Call Hierarchy** (Aufrufhierarchie anzeigen) oder verwende die Befehlspalette (`Strg+Shift+P`) und suche nach `Call Hierarchy`. Die Tastenkombination ist bei der Standardbelegung unter Windows und Linux `Shift+Alt+H`.

In der geöffneten Aufrufhierarchie (in der Referenzansicht von VS Code) findest du oben in der Titelleiste der Ergebnisansicht ein Symbol zum Wechsel der Aufrufrichtung. Fahre mit der Maus über das Symbol, um den Namen der Aktion zu sehen:

- **Show Incoming Calls**: Wer ruft die ausgewählte Prozedur bzw. den Operator auf?
- **Show Outgoing Calls**: Welche Prozeduren und Operatoren werden von der ausgewählten Programmeinheit aufgerufen?

Die Schaltfläche zeigt jeweils die Aktion zum Wechsel in die andere Richtung an, nicht die aktuelle Richtung. Alternativ kannst du einen Eintrag im Hierarchiebaum mit der rechten Maustaste anklicken und dort die gewünschte Aufrufrichtung wählen. Klappe die Einträge auf, um weitere Aufrufebenen zu verfolgen. Die genaue Anordnung der Schaltflächen hängt von der VS-Code-Version und der Fensterbreite ab.

Ein Beispiel:

```pearl
MODULE CallTest;
PROBLEM;

Helper: PROC;
END;

Work: PROC;
    CALL Helper;
    CALL Helper;
END;

Runner: TASK;
    CALL Work;
END;

MODEND;
```

Bei `Helper` erscheint `Work` als Aufrufer (zwei Aufrufstellen); bei `Work` erscheinen `Runner` als Aufrufer und `Helper` als aufgerufene Prozedur. Operatorüberladungen werden anhand ihrer konkreten Signatur unterschieden. Lokale SPC/PROC-Paare bilden ein Ziel. Bekannte, aber fehlerhafte Aufrufversuche werden als solche gekennzeichnet.

Die Hierarchie gilt für die analysierte Übersetzungseinheit und den beim Öffnen ausgewählten Include-Kontext. Nach einer Neuanalyse muss die Hierarchie gegebenenfalls neu geöffnet werden. Ein Wechsel des Include-Kontexts ändert eine bereits geöffnete Hierarchie nicht. Die Standard-LSP-Schnittstelle kann nur Aufrufbereiche in der Datei des Aufrufers anzeigen; bei Aufrufen in anderen Include-Dateien bleibt die Beziehung erhalten, die betreffenden Bereiche werden ausgelassen und im Detailtext gezählt.

Indirekte Aufrufe über REF PROC, Builtins und unbekannte Ziele werden nicht als statische Zielknoten angezeigt. REF-Adressübertragungen und TASK-Aktivierungen sind keine Prozeduraufrufe. Die Hierarchie ist kein Nachweis der Laufzeitausführung und verknüpft keine externen GLOBAL-Symbole über Modulgrenzen.

### PEARL-Include-Dateien in VS Code

RTOS-UH verwendet für PEARL-Include-Dateien häufig die Dateiendungen `.h` und `.H`. VS Code erkennt diese standardmäßig als C/C++-Headerdateien.

Dadurch können C/C++-Language-Server wie clangd versuchen, PEARL-Quelltext zu analysieren. Dies führt zu zusätzlichen, unzutreffenden Fehlermeldungen und kann die Entwicklungsumgebung beeinträchtigen.

Für PEARL-Projekte empfiehlt sich deshalb folgende Einstellung in `.vscode/settings.json`:

```json
{
    "files.associations": {
        "*.h": "pearl",
        "*.H": "pearl"
    }
}
```

Die Datei `.vscode/settings.json` sollte in die Versionsverwaltung des Projekts aufgenommen werden, damit alle Entwickler dieselbe Sprachzuordnung verwenden.

Bei gemischten PEARL- und C/C++-Projekten muss die Zuordnung gegebenenfalls auf einzelne Dateien oder Verzeichnisse beschränkt werden.

## Entwicklung

### Build

Da das Projekt aktuell keinen Buildprozess hat:

npm run compile

### Tests

Momentan sind keine Tests vorhanden:

npm test

## Beiträge

Beiträge sind willkommen!

Indem du einen Beitrag (Pull Request) einreichst, erklärst du dich einverstanden,
dass dein Code unter der GPLv3 oder einer späteren Version veröffentlicht wird.
Weitere Details stehen in der Datei CONTRIBUTING.md.

## Lizenz

Dieses Projekt steht unter der GNU General Public License Version 3 (GPLv3) oder später.

Du darfst den Code ausführen, studieren, verändern und weitergeben,
solange sämtliche Weitergaben unter derselben Lizenz erfolgen.

Den vollständigen Lizenztext findest du in der Datei LICENSE
oder online unter:

https://www.gnu.org/licenses/gpl-3.0.html

## Hinweise

- Da die GPLv3 nicht mit den Nutzungsbedingungen des Microsoft Marketplace kompatibel ist,
  wird die Extension nicht über den offiziellen Marketplace veröffentlicht.
- Für GPL-kompatible Distribution wird die Extension über:
  - Open VSX Registry (geplant) oder
  - manuelle VSIX-Downloads
  bereitgestellt.

(C) 2025, 2026 Jan Bartels

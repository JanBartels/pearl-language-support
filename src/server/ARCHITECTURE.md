# Projektquellen

Dieses Dokument beschreibt die Architektur des Projekts.

Die Implementierung befindet sich im öffentlichen GitHub-Repository:

https://github.com/JanBartels/pearl-language-support/tree/Dev_0_5

Die hier genannten Referenzimplementierungen sind Einstiegspunkte in den
Quellcode und gelten als maßgebliche Beispiele für die jeweiligen
Architekturkonzepte.

# Allgemeine Grundsätze

Eine Verletzung einer Architekturinvariante ist ein Programmierfehler und soll möglichst früh und möglichst laut sichtbar werden.

Wenn genau ein Objekttyp die nötige Information vollständig besitzt und keine zentrale Typabfrage entstehen soll, dann darf dieses Objekt auch die entsprechende Auswertungsmethode besitzen.

instanceof ist in der fachlichen Compilerlogik verboten. Zulässig ist es nur an klar definierten Infrastrukturgrenzen, wenn damit technische Eigenschaften geprüft werden, die sich nicht sinnvoll polymorph ausdrücken lassen (z. B. Typprüfung eines unknown im catch oder Prüfung auf FileSource für #include).

---

## Fachliche Modelle möglichst klein halten

Neue fachliche Konzepte sollen nur die Informationen enthalten, die sie
tatsächlich beschreiben.

Es sollen keine Methoden oder zusätzliche Zustände eingeführt werden,
solange diese fachlich nicht erforderlich sind.

Beispiele:

- `SourceValue` beschreibt einen Wert mit Quelltextposition.
- `AstLookupResult` beschreibt das Ergebnis einer AST-Suche.
- `MacroReference` beschreibt eine Makroverwendung.
- `FoldingRegion` beschreibt einen faltbaren Quelltextbereich.

---

# Parser- und Recovery-Strategien

## Allgemein

### Infrastruktur zuerst entwickeln

Neue Sprachbereiche sollen zunächst genutzt werden, um Parserinfrastruktur aufzubauen.

Erst danach werden größere Sprachbereiche implementiert.

Beispiel:

Der SYSTEM-Teil diente als Experimentierfeld für

- Parserstruktur
- Recovery
- ParserBase
- Validierung
- TailParser

Dadurch steht für den wesentlich komplexeren PROBLEM-Teil bereits eine stabile Infrastruktur zur Verfügung.

## Parserstrategien

### Parser entsprechend der Grammatik strukturieren

Parser sollen möglichst direkt die Grammatik widerspiegeln. Die Implementierung soll sich wie eine EBNF-Regel lesen und nicht durch Tokenverwaltung oder Fehlerbehandlung dominiert werden.

**Gut:**

```text
Declaration =
    Identifier
    ":"
    Object
    ";"
```

```ts
const identifier = this.expectIdentifier();
this.expectColon();

const object = this.parseObject();

this.expectSemicolon();
```

---

## Parser dürfen "langweilig" sein

Ein guter Parser besteht überwiegend aus:

- `expect...()`
- `accept...()`
- `parse...()`

Recovery ist auf wenige klar benannte Stellen beschränkt.

Die Grammatik soll beim Lesen unmittelbar erkennbar sein.

---

### Parser in kleine Produktionen zerlegen

Komplexe Produktionen werden in kleine, fachlich benannte Methoden zerlegt.

Beispiele:

- `parseDirection()`
- `parseHexNumber()`
- `parseParameterList()`
- `parseHexParameter()`
- `parseIntegerParameter()`

Dadurch wird die Grammatik sichtbar und die Fehlerbehandlung lokalisiert.

---
### Parserprimitive möglichst dumm halten

Parserprimitive sollen nur eine klar definierte Aufgabe erfüllen.

Beispiele:

- `parseDirection()` liest lediglich eine Richtung.
- `expectIdentifier()` liest lediglich einen Identifier.
- `expectHexLiteral()` kennt keine fachlichen Regeln.

Ob ein Grammatikbestandteil optional oder verpflichtend ist, entscheidet ausschließlich die aufrufende Grammatikproduktion.

Dadurch bleiben Parserprimitive universell wiederverwendbar.

---

### Fachliche Entscheidungen möglichst spät treffen

Der Parser soll Informationen zunächst möglichst unverändert übernehmen.

Beispiele:

- fehlende Richtung wird erst beim AST-Aufbau auf einen Defaultwert gesetzt.
- Hexzahlen werden zunächst als Text übernommen.
- Platzhalter werden erst beim Knotenaufbau eingefügt.

Dadurch bleibt möglichst lange erhalten, was tatsächlich im Quelltext stand.

---

### Kleine Parserprozeduren statt tiefer if-Kaskaden

Komplexe Produktionen werden in kleine fachliche Prozeduren zerlegt, die einen einzelnen Grammatikbestandteil vollständig verarbeiten.

Bei einem Fehler wird die lokale Recovery durchgeführt und anschließend unmittelbar mit `return` beendet.

Beispiel:

```ts
private parseHexParameter(
    name: string,
    digits: number
): string | undefined {

    if (!this.expectEquals()) {
        this.synchronizeParameter();
        return undefined;
    }

    const literal = this.expectHexLiteral(...);
    if (!literal) {
        this.synchronizeParameter();
        return undefined;
    }

    if (!this.checkHexLiteralComplete(...)) {
        this.synchronizeParameter();
        return undefined;
    }

    ...
    return value;
}
```

Dadurch entstehen keine tief verschachtelten `if`-Konstruktionen.

Jede Parserprozedur besitzt genau einen fachlichen Verantwortungsbereich und beendet ihre Arbeit unmittelbar nach einem nicht mehr lokal behandelbaren Fehler.

Vorteile:

- lineare Kontrollstruktur
- klar erkennbare Recovery-Punkte
- geringe Verschachtelung
- Wiederverwendbarkeit
- Parsercode folgt unmittelbar der Grammatik

---

### LL(1)-Grammatik bewusst auf Tail-Parser zuschneiden

Nicht jede fachliche Grammatik eignet sich unmittelbar für einen rekursiven Abstieg.

Deshalb darf die interne Parsergrammatik bewusst umgeformt werden, solange sie dieselbe Sprache beschreibt.

Beispiel:

```text
SystemDeclaration =
      Identifier ";"
    | Identifier ":" InterruptSystem
    | Identifier ":" DationSystem
```

wird intern zu

```text
SystemDeclaration =
    Identifier SystemDeclarationTail ;

SystemDeclarationTail =
      ";"
    | ":" InterruptSystemTail
    | ":" DationSystemTail ;
```

Dadurch wird nach dem gemeinsamen Präfix (`Identifier ":"`) genau einmal entschieden, welcher Tail-Parser zuständig ist.

Vorteile:

- keine doppelte Implementierung gemeinsamer Präfixe
- natürliche LL(1)-Entscheidung
- Parser spiegeln die gemeinsame Struktur der Grammatik wider
- Tail-Parser können gemeinsame Hilfsroutinen (`parseDirection()`, Parameterparser usw.) verwenden

Dieses Prinzip kann später auch im PROBLEM-Teil auf größere Sprachkonstrukte angewendet werden.

Referenzimplementierung:
- `/src/server/parser/moduleParser.ts`
- `/src/server/parser/shellCommandParser.ts`
- `/src/server/parser/parserBase.ts`
- `/src/server/parser/tailParser.ts`

---

### Gemeinsame Parserprimitive in ParserBase

Wiederkehrende Parseroperationen gehören in `ParserBase`.

Beispiele:

- `acceptComma()`
- `expectSemicolon()`
- `expectLeftParenthesis()`
- `acceptEquals()`

Dadurch verschwindet Tokenmechanik aus den Fachparsern.

---

### Semantik nicht in den Parser verlagern

Der Parser entscheidet ausschließlich anhand der Grammatik.

Beispiel:

```pearl
MyEv: EV12345678);
```

ist grammatisch eine ALPHIC-Dation.

Ob `MyEv` später als `INTERRUPT` verwendet wird, entscheidet ausschließlich die Semantik.

Der Parser soll niemals versuchen, die Absicht des Programmierers zu erraten.

---

### Parser erzeugen möglichst vollständige ASTs

Auch bei Syntaxfehlern soll der Parser möglichst einen vollständigen AST erzeugen.

Fehlende Werte werden durch sinnvolle Platzhalter ersetzt.

Beispiele:

- Modulname → `<error>`
- fehlende Interruptmaske → `"00000000"`
- fehlende Richtung → Standardwert beim Knotenaufbau

Dadurch können spätere Compilerphasen weiterarbeiten.

Nur vollständig zerstörte Konstruktionen werden verworfen.

---

### Lexer und Parser sauber trennen

Objektiv erkennbare Zeichenklassen gehören in den Lexer.

Beispiel:

```
0240FFFC
```

wird als

```
HexDigitSequence
```

tokenisiert.

Der Parser entscheidet anschließend, ob dieses Token an der aktuellen Grammatikstelle zulässig ist.

Dadurch entfallen Parserkonstruktionen, die mehrere Tokens wieder zusammensetzen müssen.

---

### Fachliche Typen statt Stringanalysen

Auch lexikalisch eindeutig unterscheidbare Formen derselben fachlichen
Kategorie erhalten eigene Tokenarten, wenn diese Unterscheidung für die
Grammatik relevant ist.

Beispiel:

- `IntegerLiteral`
- `FloatingPointLiteral`

Der Lexer trifft diese Unterscheidung ausschließlich anhand der Schreibweise.

Gemeinsame grammatische Abstraktionen werden dagegen im `ParserBase`
bereitgestellt. So können Parser je nach Grammatikproduktion gezielt

- `acceptIntegerLiteral()`
- `acceptFloatingPointLiteral()`
- `acceptNumberLiteral()`

verwenden.

`acceptNumberLiteral()` ist dabei keine Tokenart, sondern eine gemeinsame
Parserprimitive für beide numerischen Tokenarten.

---

### Syntax und Semantik konsequent trennen

Der Parser prüft ausschließlich grammatische Regeln.

Fachliche Regeln gehören in die Semantik.

Beispiele:

Parser:

- Parameter vorhanden?
- Klammern korrekt?
- Richtung angegeben?

Semantik:

- TFU zwischen 1 und 32767
- BU-Zugriffscode 0...8
- Objekt als INTERRUPT verwendbar?

---

### Kleine Code-Duplizierung ist akzeptabel

Methoden dürfen ähnlich aussehen, wenn sie unterschiedliche fachliche Konzepte behandeln.

Beispiele:

- `validateHexLiteralLength()`
- `validateHexDigitSequenceLength()`

Fachliche Klarheit ist wichtiger als maximale Wiederverwendung.

---

# Recoverystrategien

## Recovery lokal durchführen

Jede Grammatikproduktion ist selbst für ihre Recovery verantwortlich.

Beispiel:

```
BU(...)
```

kennt ihre eigenen Synchronisationspunkte.

Der aufrufende Parser muss diese Details nicht kennen.

Beispiel:

Nicht der SYSTEM-Parser behandelt Parameterfehler.

Sondern der Parameterparser selbst.

Dadurch bleibt Recovery lokal und nachvollziehbar.

---

## Synchronisation möglichst spät

Synchronisiert wird immer auf das Ende der aktuellen Konstruktion.

Beispiele:

Parameter:

```
,
)
```

Deklaration:

```
;
```

SYSTEM-Teil:

```
PROBLEM
MODEND
```

Je kleiner der Synchronisationsbereich, desto weniger Quelltext geht verloren.

---

### Recovery niemals mit Heuristiken vermischen

Recovery soll ausschließlich die Grammatik wieder synchronisieren.

Der Parser soll niemals versuchen, die vermutete Absicht des Programmierers zu erraten.

Beispiel:

```pearl
MyEv: EV12345678);
```

wird als ALPHIC-Dation geparst.

Die spätere Semantik erkennt den eigentlichen Fehler.

Dadurch bleiben Parser und Semantik klar getrennt.

---

## Unterschiedliche Recovery-Methoden benennen

Recovery soll nicht als anonyme `synchronize(...)`-Aufrufe im Code stehen.

Stattdessen kleine Hilfsmethoden verwenden.

Beispiele:

- `synchronizeParameterList()`
- `synchronizeBUDeclaration()`
- `synchronizeInterruptDeclaration()`

Dadurch wird die Recoverystrategie dokumentiert.

---

## Nach fatalen Fehlern Konstruktion verwerfen

Kann eine Konstruktion nicht sinnvoll fortgesetzt werden, wird bis zu ihrem Ende synchronisiert.

Beispiel:

```
Expected ':' after system declaration name.
```

→ Synchronisation bis zum nächsten Semikolon.

Es wird keine teilweise Deklaration erzeugt.

---

## Nach kleinen Fehlern lokal weitermachen

Fehler innerhalb einer ansonsten gültigen Konstruktion sollen möglichst lokal behandelt werden.

Beispiele:

- ungültiger Parameterwert
- unbekannter Parameter
- fehlendes '='

Die übrigen Parameter werden weiterhin geparst.

---

## Recovery und Fehlermeldung trennen

Parserprimitive melden den Fehler.

Der aufrufende Parser entscheidet über die Recovery.

Beispiel:

```ts
const direction = this.parseDirection();

if (!direction) {
    this.synchronizeBUDeclaration();
}
```

Dadurch bleiben Parserprimitive universell einsetzbar.

---

## Synchronisationspunkte grammatikorientiert wählen

Synchronisiert wird niemals auf beliebige Tokens, sondern auf Grammatikgrenzen.

Typische Synchronisationspunkte sind:

- `)`
- `]`
- `}`
- `;`
- Abschnittsanfänge (`SYSTEM`, `PROBLEM`, `MODEND`)

---

## Recovery möglichst wenig invasiv

Es wird immer versucht, den Parser mit minimalem Informationsverlust fortzusetzen.

Beispiel:

Nach einem unbekannten Parameter wird nur bis zur schließenden Klammer synchronisiert.

Nicht der gesamte SYSTEM-Teil wird verworfen.

---

# Präprozessor

Der externe Präprozessor bildet eine eigenständige Compilerphase vor dem Parser.
Er erzeugt aus dem ursprünglichen Quelltext einen vollständig expandierten
PEARL-Quelltext mit Herkunftsinformationen. Erst danach wird dieser Text erneut
lexikalisch analysiert und an den Parser übergeben.

Die externe Präprozessierung ist nicht mit den internen RTOS-UH-Compiler-
Direktiven (z. B. `#DEFINE` und `#IF`) gleichzusetzen. Diese stellen einen
separaten, derzeit nicht in dieser Pipeline implementierten Sprachbereich dar.
Ihre spätere Verarbeitung darf die Trennung der externen Textphase von Parser
und Semantik nicht umgehen.

Parser und externer Präprozessor bleiben vollständig voneinander getrennt.

---

## Klare Trennung vom Parser

Der Parser kennt keine Präprozessor-Konstrukte.

Insbesondere kennt er nicht

- Makroexpandierung
- bedingte Übersetzung
- Include-Dateien

Er verarbeitet ausschließlich den Tokenstrom, den ein zweiter PEARL-Lexer
aus dem vollständig expandierten Quelltext erzeugt.

Dadurch bleibt der Parser unabhängig von der externen Präprozessorsemantik.

---

## Rekursive Verarbeitung von Includes und Makros

Include-Dateien werden rekursiv mit einer eigenen Präprozessorinstanz
verarbeitet; die dafür erforderlichen Zustände werden kontrolliert geteilt.
Nach dem Include wird die Verarbeitung der aufrufenden Quelldatei fortgesetzt.
Die Include-Tiefe ist begrenzt.

Makroersetzungen werden dagegen **nicht** als eigenständiger PEARL-Tokenstrom
lexikalisiert. `MacroTextExpander` expandiert ihre Texte rekursiv und erkennt
Zyklen sowie eine zu große Schachtelungstiefe.

Diese Unterscheidung ist verbindlich: Ein Makro kann erst im Zusammenspiel mit
benachbarten Textfragmenten gültige PEARL-Tokens oder Kommentargrenzen bilden.
---

## Editorinformationen erhalten

Obwohl Makros vor dem Parsen expandiert werden, dürfen editorrelevante Informationen nicht verloren gehen.

Der Präprozessor erzeugt deshalb für jede Makroverwendung eine `MacroReference`.

Dadurch können spätere LSP-Funktionen wie

- Hover
- Peek Definition
- Gehe zu Definition

implementiert werden, ohne dass Parser oder AST Makros kennen müssen.

---

## Makroexpandierung als Texttransformation

`MacroTextExpander` durchsucht Makroersetzungstexte nach weiteren Makronamen,
ohne deren Ergebnis mit dem PEARL-Lexer zu tokenisieren. Er liefert Textfragmente
und die dabei erkannten Makroreferenzen. Die Rekursion besitzt Schutz gegen
Zyklen und übermäßige Schachtelung.

`ExternalMacroExpansionWriter` überführt diese Fragmente samt Referenzen in den
Ergebnis-Builder. Zwischen Fragmenten werden **keine künstlichen Trennzeichen**
eingefügt. Deshalb können Makros beispielsweise die Zeichen `/*` und `*/`
erzeugen, die erst der abschließende Compiler-Lexer als Kommentarbegrenzer
erkennt.

Der äußere Präprozessor bleibt für Direktiven, bedingte Übersetzung, Includes
und den aktiven Makrobestand verantwortlich. Diese Aufgaben werden nicht in den
`MacroTextExpander` verlagert.

Referenzimplementierungen:
- `/src/server/preproc/macroTextExpander.ts`
- `/src/server/preproc/externalMacroExpansionWriter.ts`
- `/src/server/preproc/externalPreprocessorResult.ts`
---

## Makroreferenzen

Jede erfolgreiche Auflösung eines Makronamens erzeugt eine `MacroReference`.

Eine `MacroReference` enthält

- die Position der Makroverwendung
- die referenzierte `MacroDefinition`

Die `MacroDefinition` enthält

- Makroname
- Ersetzungstext
- Definitionsposition (falls vorhanden)

Vordefinierte Makros besitzen bewusst keine Definitionsposition.

Bei verschachtelten Makros wird die Referenz des inneren Makros auf dessen
Schreibweise im Ersetzungstext der äußeren Makrodefinition bezogen, soweit
diese physisch vorhanden ist. Die unmittelbar im Programm geschriebene äußere
Makroverwendung behält ihre eigene Position. Damit dürfen verschachtelte
Referenzen die Navigation an der äußeren Aufrufstelle nicht verdecken.

Makroreferenzen gehören zu den Präprozessormetadaten und werden nicht aus dem
AST oder den Tokens des zweiten Lexers rekonstruiert.

Referenzimplementierung:
- `/src/server/preproc/macroDefinition.ts`
- `/src/server/preproc/macroReference.ts`

---

## Makrotabelle

Die `MacroTable` repräsentiert die aktuell gültigen Makrodefinitionen.

Nur der Präprozessor greift auf die Makrotabelle zu.

Der Parser kennt weder die Makrotabelle noch Makronamen.

Referenzimplementierung:
- `/src/server/preproc/macroTable.ts`
- `/src/server/preproc/macroDefinition.ts`

---

## Include-Dateien

Include-Dateien werden rekursiv präprozessiert und als Text in das gemeinsame
Ergebnis eingefügt. Der nachfolgende Compiler-Lexer sieht einen durchgehenden,
expandierten PEARL-Quelltext. Der Parser benötigt keine Kenntnis der Dateigrenzen.

Jede eingebundene Datei besitzt eine eigene `FileSource`; ihre Textfragmente
bewahren diese Herkunft in der `ExpandedSource`. Dadurch können Diagnosen und
Editoranfragen auf die ursprünglichen Dateien zurückgeführt werden.

Die Include-Pfadsyntax wird **im externen Präprozessor** verarbeitet, nicht im
PEARL-Parser. Auch Makros innerhalb des Include-Pfads werden dort aufgelöst.
Beispielsweise funktionieren beide Formen:

```text
#define InclDir "'/home/jan/pearl-lsp'"
#include InclDir/testinc.h
#include "InclDir/testinc.h"
```

Die vorhandene Behandlung der Begrenzungszeichen und der Pfadmakros ist von
der lexikalischen Analyse des abschließenden PEARL-Texts unabhängig.

Der **erste Lexer** erkennt `#include`-Pfadfragmente, die mit einer Ziffer
beginnen (beispielsweise `12_SharedTypes.h`), als opaken
`PreprocessorText` statt als PEARL-Zahlenliterale. Dies gilt bis zum
Zeilenende der Direktive und auch für numerische Fragmente hinter einem Punkt.
Der Präprozessor fügt diese Fragmente mit den übrigen Pfad-Tokens zusammen;
gewöhnliche Bezeichner im Pfad bleiben für die Makroauflösung erhalten.
Nach dem Zeilenende gelten wieder die normalen Lexerregeln.

Die **PEARL-Zahlenliteralprüfung** wird dadurch nicht abgeschwächt. Der
zweite Lexer prüft den expandierten PEARL-Text weiterhin uneingeschränkt.
Die Korrektur findet weder im Parser noch in der Include-Dateisuche statt.

Regressionstest: `/src/server/preproc/tests/numericIncludeFilename.test.ts`.

Referenzimplementierung:
- `/src/server/preproc/preprocessor.ts`
- `/src/server/source/fileSource.ts`
---

## Herkunfts-Mapping des expandierten Textes

`ExpandedSource` repräsentiert den vollständigen expandierten Text als Folge
von Fragmenten. Unverändert übernommene Quelltextbereiche besitzen eine
zeichengetreue Zuordnung (`direct`); erzeugter Makrotext besitzt einen Anker
an seiner Makroverwendung (`generated`). Includes behalten ihre jeweilige
`FileSource` als physische Herkunft.

Eine normale `Location` bezeichnet weiterhin genau einen zusammenhängenden
Bereich innerhalb **einer** `Source`. Zwei unterschiedliche Ursprünge dürfen
nicht zu einem erfundenen, zusammenhängenden Quelltextbereich verschmolzen
werden.

- `Source.mapLocation()` und `mapToOriginalLocation()` liefern weiterhin die
  primäre Position. Bei einem Token aus verschiedenen Fragmenten bleibt der
  erste Ursprungsabschnitt der Anker.
- Direkt benachbarte, unverändert übernommene Fragmente derselben physischen
  Quelle können verlustfrei zu einem vollständigen Bereich zusammengefasst
  werden.
- `Source.mapLocations()` (optional) und `mapToOriginalLocations()` geben alle
  beitragenden Ursprungsbereiche in Ausgabereihenfolge zurück, auch über
  verschachtelte Sources hinweg.

Die Mehrfachherkunft ergänzt das bisherige Mapping; sie ersetzt weder
`Location` noch `SourceValue`. Bestehende LSP-Funktionen dürfen für ihre
primäre Navigationsposition weiterhin das einfache Mapping verwenden.

Referenzimplementierungen:
- `/src/server/source/source.ts`
- `/src/server/source/expandedSource.ts`
- `/src/server/source/fileSource.ts`
- `/src/server/core/sourceOffset.ts`
---

## Gemeinsame Fragment- und Compiler-Source (Dev_0_5, Paket 08e.1)

Die beiden Präprozessorphasen behalten ihre strikte Trennung. `ExpandedSource`
ist weiterhin das unveränderliche Ergebnis des externen Präprozessors.
`CompilerSource` ist eine separate lexikalische Source für den Compilerlauf,
der künftig interne INCLUDE-Dateien in derselben Koordinatenebene verarbeitet.
Eine interne Include-Datei wird als `FileSource` eingebunden, nicht erneut
extern präprozessiert. Die beiden Präprozessoren besitzen keinen gemeinsamen
veränderlichen Zustand.

`FragmentSource` enthält die gemeinsame Text- und Fragmentverwaltung sowie
`mapLocation()`, `mapLocations()` und `sourceFragments()`. Die bisherigen
öffentlichen Zugriffe der `ExpandedSource` und `ExpandedSourceBuilder` bleiben
bestehen. `CompilerSource` referenziert anfangs den kompletten extern
expandierten Text als direktes Fragment. Eingefügte physische Dateien und die
geteilten Fragmente des externen Textes haben jeweils eine direkte Herkunft.
Die externe Expansion bleibt als separate Source im Mapping-Graph erhalten.
Makro-generierter Text wird weiterhin über diese Zwischenebene abgebildet.

**Unveränderlicher Präfix:** Alle veröffentlichten lexikalischen Locations
bleiben stabil. `Source.retainLocation()` ist eine optionale Fähigkeit einer
kontrolliert veränderbaren Source. Der Lexer ruft sie bei der Erzeugung jeder
Location auf, also auch für bereits vorausgelesene Tokens, Kommentare und
lexikalische Diagnosen. `CompilerSource.insertSource(offset, file)` lässt nur
Einfügungen am Ende oder hinter diesem geschützten Präfix zu. Bei leeren
Locations ist auch der exakte Punkt geschützt, da eine Einfügung dort dessen
primären Herkunftsanker ändern würde. Insbesondere darf nach Veröffentlichung
eines EOF-Tokens an dessen Offset kein Text mehr eingefügt werden. Der spätere
INCLUDE-Parser muss daher die Einfügung vor Beschaffung eines solchen EOFs
veranlassen (auch bei INCLUDE ohne abschließenden Zeilenumbruch).

Die Location-Schutzgrenze sichert vergebene Offsets, nicht die lexikalische
Gültigkeit beliebiger Texteinfügungen. Der spätere IncludeManager ist dafür
verantwortlich, ausschließlich an einer vollständig verarbeiteten
Direktiven-/Zeilengrenze einzufügen und gegebenenfalls nötige Zeilentrenner
zu berücksichtigen. Außerhalb des Lexers erzeugte Locations muss der jeweilige
Erzeuger bei Bedarf ausdrücklich schützen. `insertSource()` erfindet keine
Trennzeichen und liefert einen vorläufigen Span der Einfügung; ein noch nicht
geschützter Span kann sich durch spätere Einfügungen verschieben. Die
endgültigen IncludeOccurrence-Koordinaten werden erst in 08e.4 behandelt.
Die Source-Identität bleibt während aller Einfügungen gleich. Der Text wird
bei einer Einfügung aus den Fragmenten neu zusammengesetzt; einzelne
Zeichenzugriffe des Lexers verwenden den jeweils aktuellen Text. Eine
aufwändigere indexierte Fragmentverwaltung ist zunächst nicht erforderlich
und kann bei nachgewiesenem Performancebedarf intern ergänzt werden.

`Source.sourceFragments()` beschreibt optional die Herkunft einzelner
Textteile. `originalSourceFragments()` folgt bei direkten Fragmenten auch
weiteren fragmentbasierten Zwischen-Sources. Generierte Fragmente bleiben
opak, da ihr Text nicht zeichengetreu aus dem Anker geschnitten werden kann.
Der INIT-Parser nutzt diese Fähigkeit statt einer Abhängigkeit von der
konkreten `ExpandedSource`. Die bisherige Aufteilung zusammengesetzter
CHAR-Literale und ihre Makro-Herkunft bleiben auch mit der neuen Zwischenebene
erhalten.

**Transport:** `CompilerSource.seal()` beendet die Veränderbarkeit. Nur eine
abgeschlossene `CompilerSource` darf in den Worker-Transport gelangen.
`SourceGraphWire` Version 2 kennt den zusätzlichen Typ `compiler`; der Decoder
rekonstruiert eine versiegelte CompilerSource mit derselben internen
Source-Identitätsstruktur. Der Decoder prüft neben den direkten Fragmenten
auch die vollständige, geordnete Abdeckung der ursprünglichen ExpandedSource.
Es werden keine veränderlichen Zwischenstände übertragen.

In 08e.1 bleibt die produktive Validator-Pipeline absichtlich unverändert:
Die bisherige IncludeOccurrence- und Snapshot-Infrastruktur verwendet noch
Offsets der externen ExpandedSource. Die neue CompilerSource wird zunächst
isoliert sowie mit dem tatsächlichen Lexer, Lookahead, Parser und explizitem
AST-/SourceValue-Transport getestet. Die eigentliche INCLUDE-Grammatik,
Dateiauflösung, Zeilengrenzenbehandlung, Metadaten und produktive Einbindung
folgen in getrennten Paketen.

Referenzimplementierungen:
- `/src/server/source/fragmentSource.ts`
- `/src/server/source/compilerSource.ts`
- `/src/server/source/expandedSource.ts`
- `/src/server/source/source.ts`
- `/src/server/utility/transport/sourceGraphTransport.ts`
- `/src/server/source/tests/compilerSource.test.ts`

---

## Compilerinterne INCLUDE-Syntax (Dev_0_5, Paket 08e.2)

RTOS-UH, Abschnitt 5.2.2 (S. 288-290), beschreibt INCLUDE als Ersatz einer
vollständigen Quelltextzeile, mit unquotierter betriebssystemabhängiger
Pathlist und optionaler Einrückung am Zeilenanfang. Anders als bei IF/ELSE
wird kein PEARL-Text nach dem abschließenden Semikolon weiterverarbeitet.
Der HTTP-Server verwendet zudem `SETLINE 8500` und `SETLINE=3201`.

**Lexikalische Phasentrennung:** Der Lexer unterscheidet den Eingabetyp
`external` (Default) von `compiler`. Im ersten Durchlauf bleiben die
Identifikatoren eines internen INCLUDE-Pfades für die externe Makroexpansion
zugänglich; Pfadfragmente werden nicht als PEARL-Zahlen oder unbekannte
PEARL-Operatoren diagnostiziert. Die kleingeschriebene INCLUDE-Verarbeitung
bleibt unverändert. Der zweite Lexer (`LexerTokenStream`, außerdem die
historische `Preprocessor.create()`-API für Batch-Tokenisierung) erfasst
nach dem Schlüsselwort die gesamte verbleibende Zeile als
`CompilerIncludeLine`, einschließlich CRLF/LF/CR, sofern vorhanden.
Der Inhalt wird dabei nicht als PEARL tokenisiert. Bei intern inaktivem
Text erreicht INCLUDE weiterhin weder den regulären Lexer noch den Parser.

**Synchronisation:** Der Rahmen `CompilerDirectiveSyntax` besitzt für
INCLUDE die Abschlussart `include-line`. Das Zeilentoken selbst ist eine
Lookahead-Grenze und wird ohne Beschaffung eines nachfolgenden Tokens
konsumiert. Auch ein gültiges INCLUDE am physischen EOF ohne Newline
veröffentlicht so kein EOF vor der Verarbeitung des INCLUDE. Ein leeres,
argumentloses INCLUDE am EOF ist dagegen syntaktisch ungültig und benötigt
keine Einfügung. Das eigentliche EOF bleibt unverändert ein Stream-Ende.
Die übrigen Direktiven behalten ihre bisherigen Abschlüsse.

`CompilerIncludeParser` verarbeitet nur den begrenzten Rahmen; er hat
keinen Zugriff auf den Haupt-TokenStream. Das Ergebnis `CompilerIncludeSyntax`
enthält `SourceValue`s für den unquotierten Pfad, optional SETLINE und
Semikolon, außerdem `lineEnd` als Offset direkt nach der gesamten Zeile
(einschließlich eines gegebenenfalls vorhandenen Zeilenendes). Dieser
Offset ist eine Einfügeposition, keine neu veröffentlichte leere Location.
`ParserCompilerDirectives.processDirective()` erhält das Syntaxresultat
als optionalen vierten Parameter. Fehlerhafte INCLUDE-Rahmen werden
weiterhin übergeben, jedoch ohne Syntaxresultat; Recovery bleibt auf die
Zeile begrenzt. INCLUDE erzeugt keinen regulären AST-Knoten.

Die optionale Semikolon-Schreibweise folgt den Beispielen des Handbuchs.
Die Behandlung von SETLINE als nichtnegative, exakt darstellbare Dezimalzahl
sowie von abschließenden einzeiligen Kommentaren ist vorläufige Grammatik;
weitere Pfadsonderzeichen, die tatsächlichen SETLINE-Grenzen und die
Protokollwirkung sind nicht am Originalcompiler verifiziert. Ein in die
nächste Zeile reichender Blockkommentar ist im Compiler-INCLUDE-Rahmen
nicht erlaubt; das bisherige Kommentar- und Diagnoseverhalten des ersten
Lexers bleibt dabei grundsätzlich erhalten. Compilersteuerkommentare in
INCLUDE-Zeilen werden noch nicht ausgewertet.

08e.2 führt keine Dateiauflösung durch. Der produktive InternalPreprocessor
meldet eine syntaktisch gültige INCLUDE-Direktive weiterhin als nicht
unterstützt. Eine syntaktisch ungültige Direktive erhält keine zusätzliche
Unsupported-Diagnose. Ein Integrationstest fügt eine künstliche FileSource
am gemeldeten Offset in eine CompilerSource ein, auch ohne abschließende
Newline; er belegt den Einfügevertrag, implementiert aber keinen IncludeManager.
Notwendige Zeilentrenner beim Eintritt und bei der Rückkehr aus einer Datei,
Dateigrenzen, Resolver, IncludeOccurrence und Snapshot-Erfassung bleiben
Aufgaben der folgenden Pakete.

Referenzimplementierungen:
- `/src/server/lexer/lexer.ts`
- `/src/server/parser/preproc/compilerIncludeParser.ts`
- `/src/server/parser/parserCompilerDirectives.ts`
- `/src/server/parser/tests/compilerIncludeParser.test.ts`

---

## Compilerinterne INCLUDE-Ausführung (Dev_0_5, Paket 08e.3)

`CompilerIncludeManager` wird optional an `InternalPreprocessor` übergeben.
Er erhält ausschließlich syntaktisch vollständige, aktive INCLUDEs vom
Parser an der vollständigen Zeilenbarriere. Unverarbeitete, inaktive oder
syntaktisch fehlerhafte INCLUDEs erzeugen keine Resolver-Anfragen. Der
Manager verwendet den bestehenden `IncludeSourceResolver` und fügt eine
neue physische `FileSource` in die gemeinsame `CompilerSource` ein. Die
Datei wird nicht erneut extern präprozessiert. Weder ein neuer Lexer noch
ein neuer Parser, Scope oder semantischer Arbeitszustand wird eröffnet.

**Dateikette:** Der Manager hält die aktiven internen Include-Ausführungen
mit ihrer physischen Source und ihrem exklusiven Ende im laufenden
Compiler-Offsetraum. Bei einer verschachtelten Einfügung wachsen die
Endpositionen aller noch offenen Vorgänger um die eingefügte Länge. Vor
der nächsten INCLUDE-Ausführung werden bereits verlassene Dateien anhand
der lexikalischen Position des Direktivenschlüsselworts aus der Kette
entfernt. Das gilt auch bei verschachteltem INCLUDE am physischen EOF.
Diese Kette ist ausschließlich für die Ausführung zuständig; sie ist noch
keine IncludeOccurrence- oder LSP-Metadatenstruktur.

RTOS-UH (Abschnitt 5.2.2, S. 288-290) begrenzt die interne Verschachtelung
auf acht Ebenen und verbietet rekursive Include-Ketten. Die Tiefe wird vor
der Resolver-Anfrage geprüft. Eine erfolgreiche Auflösung, deren URI
bereits in der aktiven Kette steht oder der Übersetzungseinheits-URI
entspricht, wird nicht erneut eingefügt. Dieselbe Datei darf nach der
Rückkehr wieder eingebunden werden und erhält dann eine eigene FileSource.
URI-Gleichheit ist die bestehende Identitätsregel; keine zusätzliche
Case- oder Symlink-Normalisierung. Fehlende Dateien, Rekursion und zu
große Tiefe erzeugen eine Diagnose am Pfad und die Verarbeitung der
umgebenden Datei wird fortgesetzt. Leere Dateien fügen keinen Text ein.

Relative Pfade werden innerhalb eines internen Includes relativ zur
aktuell geöffneten Datei aufgelöst. Die gesamte externe Expansion gilt
als eine Compiler-Eingabedatei; ihr relativer Bezugspunkt ist die URI der
Übersetzungseinheit, auch wenn eine Zeile aus einem externen Include
stammt. Die physische Herkunft bleibt für Navigation und Diagnosen
unverändert erhalten. Dies ist eine bewusste Projektentscheidung in
Fortführung der strikten Phasentrennung; es wird kein Dateipfad eines
extern erzeugten temporären Compiler-Inputs simuliert.

**Resolververtrag:** Der Manager führt genau die eigentliche Auflösung
über `resolveInclude()` aus, nicht eine separate `resolveIncludeUri()`-
Vorabfrage. Recording- und Snapshot-Resolver erlauben letztere erst nach
der aufgezeichneten Auflösung. Ein fehlender Dateiinhalt (`null`) ist eine
reguläre Compilerdiagnose, eine Resolver-Exception (insbesondere ein
fehlender Snapshot-Eintrag) bleibt ein Infrastrukturfehler. Auch eine
fehlgeschlagene interne Include-Ausführung wird später in die
Abhängigkeitsmetadaten aufgenommen werden (08e.4).

**Zeilengrenzen:** Die INCLUDE-Zeile bleibt im lexikalischen Offsetraum
vor der Einfügung erhalten, ist aber bereits konsumiert. Wenn beim
Eintritt oder Verlassen einer nichtleeren Datei ein Zeilenumbruch fehlt,
veranlasst der Manager einen generierten LF-Trenner; ein abschließendes
CR wird bei unmittelbar folgendem LF des Vorgängers ebenfalls durch einen
generierten LF abgeschlossen, damit die beiden physischen Zeilenenden
nicht versehentlich als ein CRLF konsumiert werden. Die optionalen
`before`/`after`-Parameter von `CompilerSource.insertSource()` geben
lediglich diese Entscheidung weiter. Der Inhalt der FileSource bleibt
exakt der aufgelöste Dateiinhalt. Generierte Trenner werden an einem
leeren physischen Span am Anfang bzw. Ende dieser Datei verankert.
Die Schutzgrenze bereits veröffentlichter Locations gilt unverändert.
Der zurückgegebene Span umfasst auch die Trenner. `fromFinalFragments()`
akzeptiert zusätzlich zu direkten Fragmenten ausschließlich solche
generierten LF-Fragmente; das vorhandene SourceGraphWire-Format kann sie
bereits darstellen. Es bleibt bei Version 2. Der SourceGraph-Decoder
muss den aktualisierten Gültigkeitsbereich kennen; ein älterer Decoder
akzeptiert diese neuen CompilerSource-Fragmente nicht.

ConditionalStack und semantische Scopes bleiben während der Einbindung
unverändert. Bedingte Direktiven und DEFINE wirken in der aktuellen
Compilation. Ob der Originalcompiler bedingte Blöcke oder mehrzeilige
lexikalische Konstruktionen über physische Dateigrenzen hinweg erlaubt,
ist noch zu prüfen; der Zwischenstand verwendet den zusammenhängenden
Compilertext mit den beschriebenen Zeilengrenzen. SETLINE bleibt
syntaktische Information, ohne Veränderung physischer LSP-Locations.
Die Sicherung/Wiederherstellung des Protokollstatus ist noch offen.

Die neue Ausführung wird über den realen Lexer, Parser und beide
semantischen Durchläufe getestet. Die produktive Validator-Pipeline
aktiviert den Manager bewusst noch nicht. Die Umrechnung externer
IncludeOccurrence-Koordinaten und die Metadaten interner Includes folgen
in 08e.4; die produktive Snapshot-Erfassung und Worker-Anbindung in
08e.5. Ein isolierter Test belegt bereits die Replay-Fähigkeit des
Managers mit einem geschlossenen, vorgegebenen Snapshot.

Referenzimplementierungen:
- `/src/server/preproc/compilerIncludeManager.ts`
- `/src/server/preproc/internalPreprocessor.ts`
- `/src/server/source/compilerSource.ts`
- `/src/server/preproc/tests/compilerIncludeManager.test.ts`

---

## Gemeinsame Include-Metadaten (Dev_0_5, Paket 08e.4)

`CompilerIncludeManager` übernimmt optional die abgeschlossenen Metadaten
(`ExternalIncludeMetadata`) aus der externen Phase. Die neue
`CompilerIncludeMetadata` kopiert Vorkommen und Abhängigkeiten, nicht deren
physische Source-Objekte. Das externe Ergebnis bleibt unverändert. Der
Manager liefert über `result` einen abgelösten Snapshot
(`CompilerIncludeResult`) mit `includeOccurrences`, `includedSourceUris`
und `watchedIncludeUris`; nach Abschluss der Compilation sind alle Spans
im gemeinsamen Compiler-Koordinatenraum. Kein zusätzlicher globaler
Abhängigkeitszustand und kein neues Transportformat sind erforderlich.

**Zwei getrennte Ketten:** Die interne Dateikette ist ausschließlich für
Pfadauflösung, Tiefe und Rekursion zuständig. Für die Navigation ist die
physische Kette maßgeblich. Eine interne Direktive aus einer extern
expandierten Headerdatei bleibt ein Kind genau dieses externen Vorkommens,
obwohl ihr Pfad gegen die Übersetzungseinheits-URI aufgelöst wird. Der
physische Ursprung des Schlüsselworts und die genaue Source-Identität
bestimmen den Elternknoten. Ein neues IncludeSite enthält den physischen
Direktivenbereich (bis zum letzten Pfad-/SETLINE-/Semikolon-Token), die
physische URI der einbindenden Datei und die aufgelöste Ziel-URI. Makrotext
wird transitiv auf seinen Aufruf zurückgeführt. Die bestehende ID aus der
Kette physischer Stellen bleibt unabhängig von lexikalischen Offsets und
von Änderungen der eingebundenen Inhalte. Die acht internen Ebenen werden
weiterhin nur anhand der Dateikette gezählt, nicht anhand der Site-Kette.

**Umrechnung:** Bei einer Einfügung verschieben sich nachfolgende externe
Vorkommen um die eingefügte Länge (einschließlich generierter Trenner).
Elternvorkommen werden erweitert. An einer gemeinsamen Grenze wird nicht
allein anhand der Offset-Gleichheit entschieden: die Site-Kette bestimmt,
welcher frühere Span das neue Include enthält. Falls der externe Toollauf
am EOF eines Headers das Zeilenende aus seiner einbindenden Datei liefert,
wird der Elternspan bis zum Ende der internen Einbindung erweitert. Auch
leere erfolgreiche Includes besitzen ein eigenes Vorkommen mit leerem
Span und eigener FileSource. Nicht zu einem Elternpfad gehörige leere
externe Vorkommen an der Einfügegrenze werden der rechten Seite
zugerechnet. Die Aufzeichnung der externen Vorkommen bleibt vollständig,
selbst wenn ihr Text später intern inaktiv ist. Die bisherige Reihenfolge
der externen Einträge bleibt erhalten; interne Einträge folgen in
Ausführungsreihenfolge. Die LSP-Sortierung verwendet weiterhin die Spans.

**Abhängigkeiten:** Erfolgreiche Einbindungen (auch leere Dateien) werden
in `includedSourceUris` eingetragen. Ausgeführte Resolverzugriffe mit
bekanntem Ziel (auch fehlende Dateien oder abgelehnte Rekursion) werden
in `watchedIncludeUris` aufgenommen. Bei `null` wird die optionale
`resolveIncludeUri()` erst nach `resolveInclude()` abgefragt. Inaktive,
syntaktisch fehlerhafte und wegen Tiefenüberschreitung bereits vor dem
Resolver verworfene Direktiven erzeugen keine neuen Abhängigkeiten.
Manager-Diagnosen in Includes tragen die nachgewiesene ID ihres Eltern-
Vorkommens. Exceptions des Resolvers werden weiterhin nicht abgefangen.

**Physische und lexikalische Auswahl:** Mit der zusätzlichen CompilerSource
müssen Parser-Locations explizit bis zur physischen Source abgebildet
werden (`mapToOriginalLocation()`); die lexikalische Location verbleibt
in der CompilerSource. Das ist u.a. für AST-Folding mit physischer
Source-Identität erforderlich. Auch zusammengesetzte Systemnamen erhalten
beide Koordinaten. Compilerseitige +G-Kommentare werden bevorzugt in
denselben lexikalischen Koordinaten wie der Prozedurkopf geprüft, mit
physischer Rückfallprüfung für bisherige direkte Lexer-/Parser-Nutzung.

Spans allein reichen nicht immer zur Auswahl: Wenn dieselbe physische URI
extern und als internes Kind derselben externen Ausführung eingebunden
wird, können die beiden Expansionsspans ineinander liegen. Die Registry
liefert bei wiederholter Einbindung daher zusätzlich optional die konkrete
`SourceOffset.occurrenceSource`. `containsSourceOffset()` prüft sie nach
transitivem Mapping; `SourceValue.contains()` prüft weiterhin zusätzlich
die lexikalische Spanne. Find References, semantische Tokens und Signature
Help berücksichtigen dieselbe Source-Identität; Folding nutzt sie bereits.
Für Legacy-Metadaten ohne Source-Objekt bleibt die frühere spanbasierte
Auswahl erhalten. Es werden keine neuen persistenten LSP-Identitäten
gebildet: die stabile IncludeOccurrence-ID und die pro Analyse zugehörige
Source-Instanz sind die maßgeblichen Identitäten.

08e.4 testet die tatsächliche Parser-/Semantik-Pipeline, die gemeinsame
IncludeOccurrence-Auswahl und einen direkten AnalysisResult-Transport.
Der produktive Validator ist noch unverändert; die Einbindung des
abgeschlossenen Metadatenresultats, die Snapshot-Erfassung der durch die
Semantik tatsächlich ausgewählten Includes und die Worker-Integration
folgen in 08e.5. Nicht alle Diagnosen tragen bereits Herkunftskennungen;
insbesondere die vollständige Behandlung lexikalischer/syntaktischer
Diagnosen und die internen Conditional-Blöcke bleiben offen. Die
Eindeutigkeit mehrerer durch eine einzige physische Makroaufrufstelle
erzeugter INCLUDE-Direktiven ist noch nicht untersucht. Die Compiler-
Protokollsteuerung, SETLINE und die übrigen offenen Sprachdetails aus
08e.3 bleiben unverändert.

Referenzimplementierungen:
- `/src/server/preproc/compilerIncludeMetadata.ts`
- `/src/server/preproc/compilerIncludeManager.ts`
- `/src/server/preproc/includeOccurrence.ts`
- `/src/server/core/sourceOffset.ts`
- `/src/server/preproc/tests/compilerIncludeManager.test.ts`

### 08e.5 – Produktive Compilerpipeline und Snapshot-Erfassung

`validation/compilerFirstPass.ts` stellt die gemeinsame Infrastruktur für
`Validator` und `AnalysisSnapshotCollector` bereit. `preprocessCompilerInput()`
führt den ersten Lexer und den externen Präprozessor vollständig aus und liefert
die externe Expansion einschließlich Originaltokens, Makro-/Include-Metadaten
und bedingter Blöcke. `runCompilerFirstPass()` verarbeitet dieses abgeschlossene
Ergebnis mit dem Compiler-Lexer, Parser, EarlySemanticPass und
InternalPreprocessor. Es gibt keine zweite, vereinfachte Konstantenauswertung.
Der Validator verwendet danach genau den von diesem Durchlauf gelieferten
SemanticAnalysisState im zweiten semantischen Durchlauf.

**Schneller Pfad:** Nur wenn der vollständig extern expandierte Text die
Zeichenfolge `#INCLUDE` enthält, wird eine CompilerSource mit
CompilerIncludeManager benötigt. Andernfalls bleiben die bisherige
ExpandedSource und ihre Koordinaten erhalten. Dieser konservative Negativtest
ist keine Suche nach Dateipfaden oder aktiven Direktiven. Auch Makros, die
erst in der externen Expansion ein `#INCLUDE` erzeugen, werden erfasst;
Vorkommen in Kommentaren können unnötige erste Durchläufe verursachen, aber
keinen spekulativen Dateizugriff. Ohne ein solches Vorkommen kann auch keine
verschachtelte interne Einbindung beginnen.

**Compilerresultat:** Die CompilerSource wird nach Abschluss des Parsens
versiegelt, bevor der zweite semantische Durchlauf und der Transport beginnen.
Der Validator übernimmt IncludeOccurrence, includedSourceUris und
watchedIncludeUris aus dem gemeinsamen CompilerIncludeResult, nicht mehr aus
den ursprünglichen externen Metadaten. Semantische Diagnosen beziehen sich auf
die tatsächliche lexikalische Source des Compilers. Lexer- und Parserdiagnosen
bleiben getrennt, bis die Parser-Recovery abgeschlossen ist. Eine eindeutige
physische Source-Instanz ermöglicht die nachträgliche Zuordnung zu einem
Include-Vorkommen auch ohne lexikalische Location. Vorhandene explizite
Herkunftskennungen werden nicht überschrieben; mehrdeutige Zuordnungen werden
nicht geraten. Externe Diagnosen bleiben in ihrer bisherigen Phase.

**Snapshot:** Nach der gemeinsamen externen Phase führt der Collector den
identischen ersten Compilerdurchlauf nur dann aus, wenn der konservative
Negativtest interne INCLUDEs nicht ausschließt. Beide Phasen nutzen denselben
RecordingIncludeSourceResolver. Nur tatsächlich ausgeführte Lookups werden
aufgezeichnet, einschließlich fehlender Ziele, aber keine inaktiven internen
Includes. Es werden weder ein vollständiger zweiter Semantikdurchlauf noch
LSP-Indizes oder ein AnalysisResult zur Erfassung aufgebaut. Quellen und
Auflösungen bleiben unveränderlich; die bisherigen Versions-/Inhalts- und
Auflösungsprüfungen, sowie harte Fehler für nicht erfasste Lookups bleiben
unverändert. Die eigentliche Analyse im lokalen Executor oder Worker beginnt
wieder mit denselben eingefrorenen Eingaben und Einstellungen. Das bestehende
Snapshot- und AnalysisResult-Wireformat sowie die Worker-Kommunikation werden
nicht erweitert.

**Kosten:** Für mögliche interne Includes wird der erste Compiler-Durchlauf
bei Snapshot-Erfassung und eigentlicher Analyse je einmal ausgeführt. Die
Erfassung bleibt vorerst synchron im Hauptthread (`snapshotCaptureMs`). Eine
spätere Optimierung durch bedarfsgesteuerte Worker-Anfragen wäre eine separate
Architekturentscheidung. Der konservative Schnellpfad bleibt für alle übrigen
Übersetzungseinheiten erhalten.

Offen bleiben insbesondere die internen Conditional-Block-Metadaten für den
LSP, nicht eindeutig zuordenbare Diagnoseursprünge, mehrfach aus derselben
Makroaufrufstelle erzeugte INCLUDE-Identitäten sowie die offenen Sprachdetails
und der HTTP-Server-Integrationstest aus 08e.6.

Referenzimplementierungen:
- `/src/server/validation/compilerFirstPass.ts`
- `/src/server/validation/validator.ts`
- `/src/server/utility/analysisSnapshotCollector.ts`
- `/src/server/validation/tests/compilerIncludePipeline.test.ts`
- `/src/server/utility/tests/workerAnalysisIntegration.test.ts`

---

## ConditionStack

Der Präprozessor verwaltet den aktuellen Zustand bedingter Übersetzung mit
einem `ConditionStack`.

Jeder Eintrag beschreibt den Zustand eines geöffneten

- `#ifdef`
- `#ifndef`

Blocks.

Der Stack entscheidet darüber, ob die Eingabe aktuell verarbeitet oder
übersprungen wird. Aus deaktivierten Zweigen dürfen keine compilerseitig
wirksamen Textfragmente oder Kommentare entstehen.

Die eigentliche Makroverwaltung bleibt davon vollständig unabhängig.

Diese Trennung vereinfacht sowohl die Implementierung als auch spätere
Erweiterungen der bedingten Übersetzung.

Nach Verlassen eines Bedingungsblocks wird der vorherige Zustand automatisch
wiederhergestellt.

---

## Präprozessordirektiven

Präprozessordirektiven werden ausschließlich vom Präprozessor verarbeitet.

Beispiele:

- `#define`
- `#undef`
- `#ifdef`
- `#ifndef`
- `#include`

Sie erscheinen niemals im AST.

---

## Vollständigen Quelltext erzeugen

Der erste Lexer erkennt die ursprünglichen Präprozessordirektiven und die
Kommentare im Eingabetext. Der externe Präprozessor verarbeitet diesen
Tokenstrom, entfernt externe Direktiven und extern inaktive Zweige, expandiert Makros
zeichenweise und fügt Includes ein. Dabei erhält er notwendige
Zeilenumbrüche und unveränderten Whitespace, ohne Trennzeichen zwischen
Makrofragmenten zu erfinden. Compilerinterne Direktiven werden in aktiven
Bereichen wie gewöhnlicher Quelltext weitergegeben.

`ExternalPreprocessorResult` umfasst:

- `source`: den vollständig expandierten Text als `ExpandedSource`,
- `macroReferences`: Referenzen für die LSP-Makronavigation,
- `conditionalBlocks`: Metadaten bedingter Übersetzung.

Der Validator verwendet die gesamte unveränderliche `ExpandedSource` als
Eingabe des **zweiten PEARL-Lexers**. Seit Paket 08a.2 werden dessen Tokens
über `LexerTokenStream` bedarfsgesteuert vom Parser bezogen.
Compiler und LSP beziehen Makroreferenzen aus
`ExternalPreprocessorResult.macroReferences`; parallele veraltete
Referenzsammlungen dürfen nicht zur primären Quelle werden.

Referenzimplementierungen:
- `/src/server/preproc/preprocessor.ts`
- `/src/server/preproc/externalPreprocessorResult.ts`
- `/src/server/validation/validator.ts`
---

## Einheitliche Textpipeline und Kompatibilitätsadapter

Die maßgebliche externe Verarbeitung ist `Preprocessor.createExpanded()`:

```text
Originaldatei
  -> erster Lexer (Präprozessordirektiven und Originalkommentare)
  -> externer Präprozessor (Makros, Bedingungen, Includes)
  -> ExternalPreprocessorResult / ExpandedSource
  -> zweiter Lexer (bedarfsgesteuerte PEARL-Lexik)
  -> LexerTokenStream / LookaheadTokenStream / Parser
  -> AST -> Semantik -> LSP
```

`Preprocessor.create()` bleibt als Kompatibilitätseinstieg für vorhandene
Parser- und Semantiktests erhalten, führt jedoch **dieselbe Textpipeline** aus
und liefert nach vollständiger zweiter Tokenisierung einen `ArrayTokenStream`
zurück. Dieser Kompatibilitätsweg bleibt zunächst unverändert.
Es darf keine zweite tokenbasierte Makroexpansionslogik daneben entstehen.

Der Präprozessor kennt keine PEARL-Grammatik und erzeugt keinen AST. Damit
bleiben die Verantwortlichkeiten von Präprozessor, Lexer und Parser getrennt.

Referenzimplementierungen:
- `/src/server/preproc/preprocessor.ts`
- `/src/server/lexer/arrayTokenStream.ts`
---

## Informationen für den LSP erhalten

Informationen, die ausschließlich während der Präprozessierung bekannt sind und später für Editorfunktionen benötigt werden, sollen bereits im Präprozessor gesammelt und nicht nachträglich rekonstruiert werden.

Beispiele sind

- Makroreferenzen
- inaktive Quelltextbereiche
- Include-Hierarchie
- weitere präprozessorspezifische Metadaten

---

# Lexer

Der Lexer zerlegt den Quelltext in eine Folge objektiv erkennbarer Token.

Er trifft ausschließlich lexikalische Entscheidungen und enthält keine
grammatikspezifischen oder semantischen Regeln.

---

## Klare Trennung von Lexer und Parser

Der Lexer erkennt ausschließlich Zeichenfolgen.

Der Parser entscheidet, ob ein Token an der aktuellen Grammatikstelle zulässig
ist.

Beispiele:

- Hexzahlen
- Bezeichner
- Zeichenketten
- Operatoren

Dadurch bleibt der Lexer unabhängig von der Grammatik.

---

## Objektive Tokenisierung

Der Lexer entscheidet ausschließlich anhand des Quelltextes.

Er versucht niemals, die Bedeutung eines Tokens zu erraten.

Beispiel:

```
0240FFFC
```

wird stets als Hexziffernfolge erkannt.

Ob diese an der aktuellen Grammatikstelle zulässig ist, entscheidet ausschließlich
der Parser.

---

## Ersatzsymbole für Strukturklammern (08e.6a)

PEARL90 erlaubt `(/` und `/)` als Ersatzsymbole für `[` und `]`.
Der Lexer erkennt sie in beiden Phasen als jeweils ein zweistelliges
Operator-Token (Longest Match). Ein unmittelbar nach `(` beginnender
Blockkommentar hat Vorrang: `(/*` wird weiterhin als `(` und Kommentar
lexikalisiert, insbesondere bei dokumentierten Prozedurparametern.
Der TokenStream und die externe Textexpansion liefern weiterhin die
unveränderte Schreibweise.
`canonicalOperator()` vereinheitlicht ausschließlich die grammatische
Bedeutung; `ParserBase.syntaxText()` verwendet diese Operation für
Operatoren, insbesondere in `isOperator()`, in der Klammer-Lookahead-Logik
und bei der Ausdrucks-Recovery. `tokenText()` und `tokenValue()` bleiben
unverändert. Locations und SourceValues (auch die schließende
Strukturklammer für Folding und Transport) behalten den Originaltext.
Die Semantik und das AST-Wire-Format benötigen keine Änderung.
Gemischte Ersatzschreibweisen werden wie die normalen Klammern erkannt.
Die Korrektur ist von der internen INCLUDE-Infrastruktur unabhängig und
kann später separat nach Dev_0_4 rückportiert werden.


## Kontextabhängiges FREE (08e.6b)

`FREE` ist in RTOS-UH sowohl der Beginn einer BOLT-Synchronisationsanweisung
als auch ein zulässiger Prozedurname (HTTP-Server: `SPC FREE ENTRY(REF
STRUCT[] IDENT) GLOBAL;` und `FREE(Tofree);`). Der Lexer und die bestehende
Identifier-Klassifikation bleiben unverändert. Der StatementParser prüft
vor dem Synchronisationsdispatch das erste Nicht-Trivia-Token nach FREE:
`(` führt wie bei READ/WRITE zur gewöhnlichen IdentifierStatementTailParser-
Verarbeitung, ein Name weiterhin zur Synchronisationsanweisung (auch
`FREE B(1);`). Keine Symbolabfrage, kein zusätzlicher AST-Knoten und kein
implizites Builtin. Auflösung, Signatur und Referenzen verwenden die
bestehende Semantik; ein nicht vereinbartes FREE(...) ist ein gewöhnlicher
unbekannter Aufruf. Der lesende Lookahead endet an Direktivenbarrieren.
Die gemeinsame Trivia-Suche wird auch für READ/WRITE verwendet; deren
weitere Mehrdeutigkeitsauflösung bleibt unverändert. Die Korrektur ist
unabhängig von internen Includes und separat rückportierbar.


## Adressierbarer CHAR-Literalspeicher bei REF-Transfers (08e.6c)

Der HTTP-Server (FILEERR.INC) verwendet erfolgreich `REF INV STRUCT[]`
als Adresse eines CHAR-Literals. Dies ist eine Abweichung vom generellen
Konstantenausschluss bei Zeigerzuweisungen im RTOS-UH-Handbuch 5.6.2.1.
Die Compilerproben K00-K11 bestätigen folgende Regeln für Zuweisungen: ein direktes CHAR-Literal (auch geklammert)
besitzt adressierbaren, aber unveränderlichen Speicher. Ein generisches
`REF INV STRUCT[]` oder ein typgebundenes `REF INV CHAR(n)` mit exakt
passender Länge ist zulässig; schreibbare Referenzziele, abweichende Typen
oder Längen, numerische und BIT-Literale sowie berechnete CHAR-Ausdrücke
(auch konstantes CAT) sind nicht zulässig. Keine Wertkonversion, Kürzung
oder implizite Dereferenzierung findet bei diesem Referenztransfer statt.

`classifyReferenceTransferSourceInfo()` ergänzt die gewöhnliche
Objektklassifikation um `literal-storage`. Sie wird nur beim REF-Transfer
in Zuweisung/RETURN verwendet; `classifyObjectExpressionInfo()` bleibt
unverändert, insbesondere für IDENT, Zuweisungsziele und Namen.
`isReferenceTransferCompatible()` prüft den adressierbaren Literalspeicher
als geschützte typgebundene Referenz mit der bestehenden Typkompatibilität.
Der Ausdruck selbst behält seinen CHAR-Typ; es wird weder ein Symbol noch
ein AST-Knoten oder eine künstliche Speicheradresse erzeugt. INV auf der
Referenzvariablen und CONT bleiben unverändert. Die bisherige generische
REF-Parameter-Ausnahme einschließlich Warnung bei schreibbarem Ziel bleibt
wegen widersprüchlicher Compilerbefunde (Regression24 gegenüber M30)
vorläufig unverändert; nur die Erkennung des Literal-Ausdrucks wird gemeinsam
verwendet. Diese historische Warnungsentscheidung wurde nach TEST11
revidiert (siehe REF-Korrekturen nach V0.5.2). Typgebundene REF-Parameter und REF IDENT werden dadurch nicht
für Literale geöffnet. INIT und die bisherige Typauflösung komplexer
CHAR-Literale sind nicht Bestandteil dieser Korrektur. Die Korrektur ist
unabhängig von internen Includes und separat nach Dev_0_4 rückportierbar.

---

## REF-Rückgabetypen und CHAR-Literalparameter (V0.5.1 Paket 02)

K12, K13, K14, K16, K18 und K19 scheitern im PowerPC-RTOS-PEARL90-16.7-M
bereits am Prozedurkopf mit `Data- or object-types do not match` bei
`RETURNS(REF INV ...)`. K15/K17 scheitern dagegen am RETURN eines
CHAR-Literals mit schreibbarem REF-Ergebnistyp. Die Zuweisungsregeln
bleiben unverändert. `SemanticTypeResolver.resolveProcedureResultType()`
prüft die Ergebnistyp-Position nach der regulären Typauflösung und meldet
`semantic.invariant-reference-result` am INV bzw. am verwendeten TYPE-Namen.
Ein ungültiger Ergebnistyp bleibt semantisch unbekannt; der Rumpf wird
weiter analysiert, aber keine kaskadierende RETURN-Typprüfung ausgeführt.
Die gemeinsame Prozedursignatur (SPC PROC/ENTRY und REF PROC) und TYPE-Aliase
übernehmen diese Regel als vorläufige Verallgemeinerung; direkt bestätigt
sind nur PROC-Definitionen. OPERATOR-Ergebnistypen bleiben bis zur gesonderten
Prüfung unverändert. REF INV als Daten- oder Parametertyp bleibt zulässig.

M29 bestätigt CHAR-Literale als Aktualparameter für `REF INV STRUCT[]`
per value; M31-M33 lehnen die typgebundenen REF- bzw. IDENT-Varianten ab.
M30 lehnt `SinkProc('abc')` mit schreibbarem generischem REF ab, während
Regression24.P (Reg10) ausdrücklich `Reg10P('huhu')` als vom Compiler
akzeptiert dokumentiert. Ohne vergleichbare Listings für diese Fälle ist
keine allgemeine Verschärfung begründet. `semantic.mutable-reference-to-character-literal`
bleibt vorläufig eine Warnung. Gezielte Folgeproben (Runde 11) vergleichen
Literaltext, Länge und leeren gegenüber explizit mit RETURN abgeschlossenen
Prozedurrümpfen sowie geschützte Ergebnistypen in SPC und TYPE-Aliasen.
Die Literal-Adressierbarkeit für Zuweisungen ist davon unabhängig.
Die vorläufigen Entscheidungen dieses Abschnitts wurden durch TEST11
überprüft und teilweise revidiert (siehe REF-Korrekturen nach V0.5.2).

Für NIL bei gewöhnlichen IDENT-Parametern siehe Paket 04. Bei konkurrierenden
ALT-Angaben ist die erste passende Alternative als Laufzeitverhalten plausibel,
aber durch die Compilation allein nicht bestätigt. P_PPC und P_68K sind
gegenseitig ausschließende, analog verwendete Compilerkonstanten.

---


## INV-Schutz bei Referenztransfers und Selektoren (V0.5.1 Paket 03)

Die Originalcompilerproben L00-L28 (PowerPC-RTOS-PEARL90-16.7-M) zeigen,
dass der generische REF-Typ den INV-Schutz nicht grundsätzlich aufhebt.
L02/L04/L08-L12, L13-L16 und L19/L21/L22 lehnen einen Schutzverlust bei
gewöhnlichen INV-Objekten bzw. REF INV-Werten ab. L05, L07, L20 und L28
akzeptieren dagegen die Adressübertragung eines Feldelements einer als
`INV CfgType IDENT` übergebenen Struktur an eine veränderbare REF,
auch an eine typgebundene REF (L07). Die Herkunft der Adresse ist deshalb
zusätzlich zur Typkompatibilität entscheidend.

`classifyBoundNameExpressionInfo()` erhält eine optionale Schutzherkunft
(`direct-object`, `ident-structure-component`). Die effektive
`assignmentProtected`-Eigenschaft und der Schutz aller NameAccessSegments
bleiben unverändert. An einer REF-Dereferenzierungsgrenze endet die vom
INV-IDENT-Parameter geerbte Herkunft; REF INV schützt unabhängig davon
das Ziel. `classifyReferenceTransferSourceInfo()` übernimmt diese Herkunft
für Zuweisungen und RETURN, während die allgemeine Objektklassifikation
für IDENT, Schreibzugriffe und andere Verbraucher unverändert bleibt.

`checkReferenceTransfer()` baut auf der bestehenden strikten
`isReferenceTransferCompatible()`-Prüfung auf. Der Resulttyp unterscheidet
kompatibel, inkompatibel, unbekannt, zulässigen Schutzverlust einer
Strukturkomponente sowie einen unzulässigen Transfer einer geschützten
Referenzvariablen. Nur bei einer geschützten Komponente aus einem
INV-IDENT-Strukturzugriff, deren Adresse (kein REF-Wert und kein Literal)
ansonsten exakt zum Referenzziel passt, darf für eine veränderbare REF
der geerbte INV-Schutz bei Zuweisung/RETURN umgangen werden. Dafür wird
`semantic.reference-component-protection-loss` als Warnung gemeldet.
Die Zulässigkeit anderer Komponentenformen derselben Zugriffskategorie
(z.B. skalare oder verschachtelte Komponenten statt Feldelemente) ist
vorläufig aus L05/L07/L20/L28 abgeleitet. Ein direkter Schreibzugriff
bleibt ein Fehler; falsche Zieltypen und REF INV-Werte werden nicht durch
die Ausnahme erlaubt. INV-Objekte ohne bestätigte IDENT-Strukturherkunft
und Schutz durch REF INV bleiben konservativ behandelt.

L18 zeigt, dass selbst ein `INV REF CHAR(10)`-Wertparameter mit
veränderbarem Ziel nicht in `REF STRUCT[]` übernommen werden darf
(`You cannot modify invariant objects!`). Bei direkt ausgewählten
INV-Referenzvariablen und ansonsten kompatiblem veränderbarem REF-Ziel
meldet die Transferprüfung deshalb `semantic.protected-reference-variable-transfer`
als Fehler. Die Übertragung auf typgebundene Zielreferenzen, andere direkte
INV-Referenzvariablen und RETURN ist vorläufig; Transfers an REF INV-Ziele
bleiben unverändert. INV der Referenzvariablen und INV des Referenzziels
bleiben unterschiedliche Eigenschaften; CONT und reguläre Wertlesezugriffe
ändern sich nicht. Für REF-Komponenten als Referenzwerte ist keine
weitergehende Ausnahme eingeführt. INIT und die Parameterprüfung bleiben in Paket 03 unverändert; zur
IDENT-Parameterprüfung siehe Paket 04. Kein AST-, Symbol- oder Transportformat
wird geändert.

---

## IDENT-Ausnahmen einschließlich CDL und NIL (V0.5.1 Paket 04)

M00-M04 bestätigen im PowerPC-RTOS-PEARL90-16.7-M, dass ein schreibbarer
`REF STRUCT[] IDENT`-Formalparameter auch INV-geschützte Referenzvariablen
akzeptiert: sowohl Referenz-Feldelemente einer INV-IDENT-Struktur (ENTRY
und PROC) als auch eine direkt deklarierte `INV REF STRUCT[]`-Variable.
M05/M06 lehnen dagegen die geschützte Variable an einem typgebundenen
`REF FIXED IDENT`- bzw. gewöhnlichen `FIXED IDENT`-Formalparameter ab.
L26 bestätigt weiterhin die Übergabe einer `REF INV CHAR(10)`-Variablen
an `REF STRUCT[] IDENT`. Schutz der Zeigervariablen und Schutz ihres
Zielobjekts bleiben unabhängige Eigenschaften.

`validateProcedureActualParameters()` behandelt die Ausnahme ausschließlich
bei einem aufgelösten generischen REF-IDENT-Formaltyp ohne Ziel-INV und
bei tatsächlichen, als Objekte klassifizierten REF-Aktualparametern.
Die bestehende Typprüfung bleibt erhalten. Bei schreibbarem Formalparameter
und geschützter Referenzvariablen wird
`semantic.reference-variable-protection-loss` als Warnung gemeldet;
`semantic.reference-target-protection-loss` bleibt die getrennte Warnung
für REF INV. Treffen beide Eigenschaften zu, werden beide Warnungen
ausgegeben. Die Übertragung der Variablen-Ausnahme auf typgebundene
REF-Aktualparameter, weitere geschützte REF-Komponenten und TYPE-Aliase
ist eine vorläufige Verallgemeinerung, keine gesondert bestätigte Probe.
Die bereits vorhandene Unterstützung von CDL (TEST.P: `CHAR(1) IDENT`,
`REF STRUCT[] IDENT`, aktueller REF-PROC-TYPE-Alias) wird über dieselbe
Regel getestet; kein namensabhängiger CDL-Sonderfall. Typgebundene REF IDENT,
REF INV STRUCT[] IDENT, gewöhnliche IDENT und REF-Wertparameter behalten
ihre bisherigen Regeln. Der Schutz der tatsächlichen Objekte und Selektoren
bleibt außerhalb dieser Parameterprüfung unverändert.

M12-M15 bestätigen NIL als abwesenden DATION-IDENT-Aktualparameter für
verschiedene Richtungen/Klassen und PROC/ENTRY. Die bestehende Ausnahme
bleibt ohne Warnung bestehen. M16 akzeptiert NIL auch bei `FIXED IDENT`;
bei gewöhnlichen nicht-REF IDENT wird NIL (auch geklammert) deshalb mit
`semantic.nil-identification-argument` als Warnung zugelassen: ein Zugriff
im Prozedurrumpf kann die Adresse 0 dereferenzieren. Die Anwendung auf
andere nicht-REF IDENT-Typen, INV-Formale und REF-PROC-Aufrufe ist eine
vorläufige Verallgemeinerung. M17 und M33 bestätigen, dass REF IDENT ein
tatsächliches REF-Objekt verlangt; NIL und CHAR-Literale bleiben hier Fehler.
NIL bleibt ohne eigenen SemanticType und wird nicht als Objekt klassifiziert.
Die gemeinsame Prüfung gilt für CALL und Ausdrucksaufrufe; Builtin-IDENT,
Zuweisung, INIT, RETURN und allgemeine Typkompatibilität ändern sich nicht.
Kein AST-, Symbol- oder Transportformat wird geändert.

## Fachliche Token statt Textanalysen

Wiederkehrende fachliche Zeichenfolgen erhalten eigene Tokenarten.

Beispiele:

- `HexDigitSequence`
- `BitStringLiteral`
- `CharacterStringLiteral`

Dadurch entfallen spätere Textanalysen oder reguläre Ausdrücke im Parser.

Referenzimplementierung:
- `/src/server/lexer/token.ts`

### Mehrdeutige Hexziffernfolgen am Anfang eines Identifiers (0.3.2)

Im RTOS-UH-SYSTEM-Teil sind unpräfixierte Hexwerte zulässig, die mit
`A` bis `F` anfangen, beispielsweise `BU(FF0F0006,8)` (RTOS-UH 6.2)
oder `EV(ABCDEF12)`. Diese Zeichenfolgen entsprechen zugleich der
lexikalischen Schreibweise normaler Bezeichner (`DCL FACE FIXED;`).

Ein globales Umtokenisieren in `HexDigitSequence` würde gültige Bezeichner
zerstören und verstieße gegen die kontextfreie Lexerentscheidung.
Daher gilt:

- Der Lexer erzeugt weiterhin `TokenKind.Identifier` und kennzeichnet
  ausschließlich lexikalisch, ob alle Zeichen Hexziffern sind
  (`Token.hexDigitIdentifier`). `HexDigitSequence` für ziffernbeginnende
  Hexfolgen bleibt bestehen.
- Nur die Parserprimitive `acceptHexDigitSequence()` berücksichtigt bei
  entsprechendem Grammatikbedarf auch diese gekennzeichneten Identifier.
  `parseHexNumber()` bleibt die gemeinsame Schnittstelle für `BU` und `EV`.
- Normale Identifier-Produktionen bleiben unverändert. Weder Parser noch
  Semantik zerlegen dazu Tokens nachträglich oder verwenden reguläre
  Ausdrücke zur Erkennung der Zeichenfolge.
- Die TextMate-Farbgebung ist hiervon unabhängig und entscheidet nicht über
  die syntaktische Zulässigkeit.

---

## Zwei Sichten auf Quelltextpositionen

Während der Präprozessierung entstehen zwei gleichberechtigte Sichtweisen auf
eine Position im Quelltext.

### Compilersicht

Die Compilersicht beschreibt nach der externen Präprozessierung die Position
im vollständig expandierten Text (`ExpandedSource`). Der zweite Lexer und die
compilerseitige Kommentarverarbeitung verwenden diese gemeinsame Quelle.

Originaltokens des ersten Lexers besitzen dagegen Positionen in der jeweiligen
Eingabe-`Source`. Solche Positionen dürfen nicht ohne explizite Zuordnung mit
Offsets aus der `ExpandedSource` verglichen werden.

### Editorsicht

Die Editorsicht beschreibt die Position des Quelltexts, den der Benutzer
tatsächlich geschrieben hat.

Sie wird für sämtliche LSP-Funktionen verwendet, beispielsweise

- Hover
- Go to Definition
- Peek Definition
- Diagnosen
- Semantic Tokens

### Explizites Location-Mapping

Eine `Location` beschreibt zunächst immer die Position innerhalb ihrer
aktuellen `Source`.

Die Abbildung auf die ursprüngliche Quelldatei erfolgt bewusst nicht
automatisch.

Stattdessen wird sie bei Bedarf explizit über `Source.mapLocation()` bzw.
`mapToOriginalLocation()` durchgeführt. Wenn mehrere Ursprungsbereiche
benötigt werden, stehen ergänzend `Source.mapLocations()` und
`mapToOriginalLocations()` zur Verfügung.

Dadurch kann jede Compilerphase selbst entscheiden, welche Sicht auf den
Quelltext benötigt wird.

Diese Trennung vermeidet implizite Positionsumrechnungen und macht den
Übergang zwischen Compiler- und Editorsicht jederzeit nachvollziehbar.

---

## Quelltextpositionen

Der Lexer erzeugt für jedes Token eine vollständige `Location`.

Eine `Location` beschreibt einen Bereich innerhalb einer `Source` ausschließlich
durch Offsets.

Dadurch können Positionen effizient verglichen, verschoben und auf andere
Quellen abgebildet werden.

Die Umrechnung in Zeilen- und Spaltennummern erfolgt erst bei der Kommunikation
mit dem Language Server Protocol.

Referenzimplementierung:
- `/src/server/core/location.ts`

---

## Source-Mapping

Die Tokens des zweiten Lexers besitzen `Location`s in der `ExpandedSource`.
Diese Positionen sind für zusammenhängende compilerseitige Analysen geeignet.

Für LSP-Ausgaben wird die Herkunft explizit über
`mapToOriginalLocation()` ermittelt. `mapToOriginalLocations()` kann bei
Fragmenten mit unterschiedlicher Herkunft zusätzlich alle ursprünglichen
Bereiche erhalten. Eine einzelne `Location` kann solche nicht zusammenhängenden
Ursprünge nicht vollständig repräsentieren.

Parser und AST behalten die vorhandenen Regeln für `SourceValue` und originale
Editorpositionen. Wo die Auswertung *lexikalische Nachbarschaft* im expandierten
Text benötigt (insbesondere die Zuordnung von Parameternamen aus Kommentaren),
steht die lexikalische Position zusätzlich zur Verfügung.

Referenzimplementierungen:
- `/src/server/core/sourceOffset.ts`
- `/src/server/core/sourceValue.ts`
- `/src/server/parser/parserBase.ts`
---

## Zwei Kommentarsichten

Kommentare gehören nicht zur PEARL-Grammatik. In der Präprozessorpipeline
gibt es jedoch **zwei bewusst unterschiedliche Kommentarsichten**:

- **Originalkommentare:** Der erste Lexer erkennt Kommentare im geschriebenen
  Quelltext. Diese Sicht wird für editorbezogene Funktionen wie Folding und
  die Anzeige ursprünglich geschriebener Kommentare benötigt.
- **Compilerkommentare:** Der zweite Lexer erkennt Kommentare im vollständig
  expandierten Text. Nur diese Sicht ist maßgeblich für compilerseitige
  Optionen, semantische Auswertungen und die Dokumentation von Parametern.

Durch Makroexpansion erzeugte `/*`- und `*/`-Grenzen gehören zur zweiten Sicht.
Kommentare in deaktivierten Präprozessorzweigen dürfen die Compilersicht nicht
beeinflussen. Compiler-Steuerkommentare und AST-Positionen müssen für direkte
Positionsvergleiche auf dieselbe `Source` bezogen sein.

Referenzimplementierungen:
- `/src/server/validation/validator.ts`
- `/src/server/validation/analysis.ts`
---

## Whitespace und Kommentare

Leerzeichen und Tabulatoren besitzen in der PEARL-Grammatik gewöhnlich keine
syntaktische Bedeutung. Für die **Textexpansion** ist ihr Erhalt jedoch wichtig:
Der externe Präprozessor übernimmt unveränderte Zwischenräume und notwendige
Zeilenumbrüche aus dem Originaltext.

Zeilenumbrüche und Kommentare werden als eigene Tokens erkannt. Der Parser
überspringt solche Trivia im Allgemeinen mit `skipTrivia()`; die endgültige
Tokenisierung erfolgt aber erst nach dem Zusammenbau des gesamten Textes.

Insbesondere darf der Präprozessor an Fragmentgrenzen weder bestehende
Trennung unabsichtlich verlieren noch zusätzliche Trennung erfinden.

---

## Präprozessordirektiven

Der Lexer unterscheidet die beiden Direktivenarten ausschließlich anhand der
Schreibweise (Dev_0_5, Paket 08a.1):

- `TokenKind.PreprocessorDirective`: externe Direktiven in Kleinbuchstaben,
  z. B. `#define`, `#ifdef`, `#ifndef`, `#include`.
- `TokenKind.CompilerDirective`: compilerinterne Direktiven in Großbuchstaben,
  z. B. `#DEFINE`, `#IF`, `#IFDEF`, `#IFUDEF`, `#ELSE`, `#FIN`, `#INCLUDE`.
- `TokenKind.InvalidDirective`: lexikalisch ungültige Schreibweisen, z. B.
  `#Define`.

Die Erkennung ist unabhängig davon, ob eine konkrete Direktive unterstützt
wird. Der Lexer interpretiert die Direktiven nicht. Die besonderen
lexikalischen Regeln für externe `#define`-Ersetzungstexte und `#include`-
Dateinamen bleiben unverändert und gelten nicht für die Großschreibungsformen.

Der externe Präprozessor verarbeitet ausschließlich `PreprocessorDirective`
und behält die bisherige Fehlerbehandlung für `InvalidDirective` bei. In
extern aktiven Bereichen werden `CompilerDirective`-Tokens über die reguläre
Textausgabe mit ihrem Original-Source-Mapping weitergegeben. Nachfolgende
Tokens unterliegen weiterhin der gewöhnlichen externen Makroexpansion. In
extern inaktiven Bereichen werden auch compilerinterne Direktiven verworfen;
sie verändern niemals den externen ConditionalStack. Die Erkennung externer
Include-Guards und das externe Folding behalten ihre bisherigen Regeln.

Beide Präprozessoren bilden strikt aufeinanderfolgende Verarbeitungsphasen,
entsprechend den Originalwerkzeugen. Der externe Präprozessor muss vollständig
abgeschlossen sein, bevor der Compiler irgendeine interne Direktive auswertet.
Ein internes `#IF` kann daher kein externes `#include` verhindern; eine interne
`#DEFINE`-Konstante beeinflusst kein externes `#ifdef`. Dateien aus internem
`#INCLUDE` werden nicht nachträglich extern präprozessiert. `ExpandedSource`
bleibt das unveränderliche Ergebnis des externen Präprozessors. Eine spätere
Compiler-Source für interne Includes muss auf dieser Phasengrenze aufbauen.

Der zweite Lexer erkennt `CompilerDirective` auch im expandierten Quelltext,
einschließlich durch externe Makros erzeugter Direktiven. Zu diesem Zeitpunkt
sind nur die externen Direktiven verarbeitet. Die bedarfsgesteuerte
Tokenbeschaffung (08a.2), die Direktiven-Barriere (08a.2b) und die
parsergesteuerte Übergabe (08a.3) sind implementiert. Die Auswertung der
internen Direktiven und das Überspringen inaktiver Zweige folgen separat.

Referenzimplementierungen:
- `/src/server/lexer/token.ts`
- `/src/server/lexer/lexer.ts`
- `/src/server/preproc/preprocessor.ts`
- `/src/server/preproc/includeGuardDetector.ts`
- `/src/server/preproc/tests/directiveCaseSensitivity.test.ts`

---

## Bedarfsgesteuerte Compiler-Tokenbeschaffung (Dev_0_5, Paket 08a.2)

`Lexer.nextToken()` ist die gemeinsame lexikalische Einzeloperation. Die
bisherige `tokenize()`-Methode verwendet diese unverändert für die vollständige
Tokenisierung, insbesondere im ersten Lexer und in isolierten Tests.
Der produktive Compiler verwendet `LexerTokenStream`, der einen Lexer über
der abgeschlossenen ExpandedSource besitzt. `current()` beschafft genau ein
Token bei Bedarf und liefert bis zum Weitergehen dieselbe Instanz. `next()`
verbraucht das aktuelle Token, ohne das nächste zu beschaffen; EOF bleibt
stabil. Der Stream speichert zusätzlich die bereits erkannten Kommentare
in lexikalischer Reihenfolge und mit unveränderten Locations. Es gibt keine
zweite vollständige Compiler-Tokenliste. Nach der Parser-Traversierung bis
EOF werden die compilerseitigen Blockkommentare wie bisher für Semantik und
LSP verwendet, auch solche nach MODEND. Die Originaltokens bleiben separat
in `Analysis.tokens` erhalten.

`ForwardTokenStream` beschreibt die Vorwärtsoperationen ohne `peek()`.
`TokenStream` erweitert diese Schnittstelle um Lookahead. Der Parser akzeptiert
einen ForwardTokenStream und erzeugt wie bisher einen LookaheadTokenStream.
Der Lookahead ist der einzige Puffer für vorausgelesene Tokens; der
LexerTokenStream implementiert absichtlich keinen eigenen Lookahead.
ArrayTokenStream und andere bisherige TokenStream-Implementierungen bleiben
kompatibel. Die Source- und Tokenidentitäten werden nicht durch Kopien verändert.

### Diagnosen

Die bisherige Vorab-Tokenisierung erzeugte sämtliche Compiler-Lexerdiagnosen
vor der Parserverarbeitung. Einige Parser verwenden die Zahl der Probleme
als Recovery-Checkpoint. Bei bedarfsgesteuerter Tokenbeschaffung darf eine
Lexerdiagnose deshalb nicht irrtümlich als neue Parserdiagnose zählen.
Der Validator verwendet getrennte ProblemCollections für Compiler-Lexer
und Parser und übernimmt sie nach der Parserverarbeitung in der bisherigen
Reihenfolge in das Gesamtergebnis. Die Diagnosen des ersten Lexers und des
externen Präprozessors bleiben davon unberührt. Es werden keine Diagnosen
inaktiv gefiltert und keine lexikalischen Sprachregeln verändert.

### Direktiven-Barriere (Dev_0_5, Paket 08a.2b)

Der Compiler-Lookahead endet am ersten `CompilerDirective`-Token oder am
EOF. `isLookaheadBoundary(token)` in `tokenStream.ts` fasst beide Faelle
fuer Lookahead-Suchschleifen zusammen; die Tokenarten bleiben verschieden.
`peek(offset)` liefert bei einem Offset an oder hinter der Grenze immer
**dieselbe Instanz des Grenztokens**. Es wird kein kuenstliches EOF erzeugt,
kein Token hinter der Grenze beschafft und keine Direktive ausgefuehrt.
`eof()` ist ausschliesslich bei echtem EOF wahr. `current()` und `next()`
bleiben reine Vorwaertsoperationen. Erst der Verbrauch des aktuellen
Direktiventokens durch `next()` hebt dessen Barriere auf; der Nachfolger
wird im Compiler-Stream erst bei Bedarf beschafft. Die Barriere gilt fuer
den Compiler-Lookahead, nicht fuer den externen Praeprozessor oder rohe
Tokenarrays. Die gemeinsame Lookahead-Grenze wird in den unbeschraenkten
Suchschleifen fuer Assignment, impliziten CALL, READ/WRITE-Kompatibilitaet
und I/O-Segmente beruecksichtigt.

Die allgemeine Recovery (`synchronize()`) und lokale Ausdrucks-,
Anweisungs-, Schleifenkopf- und SYSTEM-Namens-Recovery respektieren das
Direktiventoken als Grenze. Sie konsumieren es nicht. Die bestehende
Grammatik-Recovery darf einen unterbrochenen Knoten verwerfen.
`skipTrivia()` bleibt unverändert und verarbeitet keine Direktiven.
Ein Integrationstest holt vor dem Parsen Tokens bis an eine interne
Direktive vor. Die Argumente der Direktive werden noch nicht lexikalisiert,
wenn das semantische Ereignis der vorausgehenden DCL-Produktion stattfindet.
Der Verbrauch des Direktiven-Schlüsselworts ist **kein semantischer Commit**.

### Parsergesteuerte Direktivenübergabe (Dev_0_5, Paket 08a.3)

Nur der Parser entscheidet an expliziten Grammatikgrenzen, wann eine
interne Direktive verarbeitet werden darf. Die optionale Schnittstelle
`ParserCompilerDirectives` wird ebenso wie `ParserSemanticEvents` von
außen an `Parser` und `ParserContext` übergeben. Weder Lexer noch
TokenStream oder Semantik müssen einen konkreten internen Präprozessor
kennen. Der Lookahead führt keine Direktive aus.

`ParserBase.processCompilerDirective(position)` ersetzt die temporäre
`recoverUnsupportedCompilerDirective()` aus Paket 08a.2b. Die Methode
fasst genau eine Direktive zu einer begrenzten Syntax (`CompilerDirectiveSyntax`)
zusammen und übergibt sie synchron an `processDirective(directive, position)`:

- Das Schlüsselwort ist ein `SourceValue<string>` mit Original- und
  lexikalischer Location. Die Argumente bleiben unveränderte Tokens.
- Das erste Semikolon- oder Newline-Token beendet den Rahmen und wird
  verbraucht. Die nächste Direktive bzw. das echte EOF beenden ihn ebenfalls,
  werden aber nicht verbraucht. Der Abschlussgrund und das tatsächliche
  Abschlusstoken werden mitgeliefert; kein künstliches EOF wird erzeugt.
- Beim Abschluss wird weder `skipTrivia()` noch `acceptSemicolon()`
  verwendet, weil diese Methoden den nachfolgenden Quelltext anfordern
  können. Der Empfänger erhält keinen Zugriff auf den Haupt-TokenStream.
  Nach dem Abschluss-Token wird vor der Übergabe kein weiteres Token
  angefordert. Das gilt für die bedarfsgesteuerte Compiler-Tokenbeschaffung;
  der erste Lexer und die externe Präprozessorphase bleiben unverändert.
- Kommentare und Literale sind weiterhin atomare Lexer-Tokens. Ein
  Semikolon in einem String ist kein Abschluss. Der Rahmen ist noch keine
  vollständige Direktiven-Grammatik; die Behandlung mehrzeiliger Tokens
  und spezieller INCLUDE-Pfade ist bei den jeweiligen Direktiven zu klären.

Die Übergabe erfolgt in der TranslationUnit, am Modulübergang und in
Shell-Kommando-Listen, im SYSTEM- und PROBLEM-Teil sowie in BodyParser-
Deklarations- und Anweisungslisten. `CompilerDirectivePosition` bezeichnet
jeweils die umgebende Grammatikgrenze, nicht die endgültige Zulässigkeit
jeder einzelnen Direktive. Eine Direktive im Inneren eines Ausdrucks,
eines Deklarationssatzes oder eines Prozedurkopfs wird nicht implizit
verarbeitet; die lokale Fehlerbehandlung lässt sie für die umgebende
Produktion stehen. Die Syntaxdiagnosen bleiben erhalten. Bei einer
Recovery im PROBLEM-Teil, die vor MODEND eine Direktive erreicht, bleibt
die Direktivenübergabe im Modul-Scope. Die konservative Synchronisation
bis MODEND bleibt erhalten; unbekannte Produktionsinhalte werden nicht
nach einer Direktive als neue Moduldeklarationen interpretiert.

Ohne angeschlossenen Empfänger wird weiterhin eine Diagnose für jede
nicht unterstützte Direktive erzeugt. Es gibt noch keinen konkreten
internen Präprozessor in der produktiven Pipeline. Insbesondere werden
keine Konstanten definiert, keine Zweige ausgewählt und keine Includes
eingefügt. Die spätere Steuerung der Quelltextbeschaffung ist eine eigene
Aufgabe; die Übergabeschnittstelle legt sie nicht fest. Die vollständig
abgeschlossene externe Präprozessorphase und deren Diagnosen bleiben
unverändert.

Referenzimplementierungen:
- `/src/server/lexer/tokenStream.ts`
- `/src/server/lexer/lexer.ts`
- `/src/server/lexer/lexerTokenStream.ts`
- `/src/server/parser/lookaheadTokenStream.ts`
- `/src/server/parser/parser.ts`
- `/src/server/validation/validator.ts`
- `/src/server/lexer/tests/lexerTokenStream.test.ts`
- `/src/server/validation/tests/lazyCompilerPipeline.test.ts`
- `/src/server/parser/parserBase.ts`
- `/src/server/parser/tests/compilerDirectiveBarrier.test.ts`
- `/src/server/parser/parserCompilerDirectives.ts`
- `/src/server/parser/tests/compilerDirectiveDispatch.test.ts`

---

## Fehler möglichst lokal erkennen

Lexikalische Fehler werden bereits vom Lexer erkannt und gemeldet.

Beispiele:

- ungültige Escape-Sequenzen
- unvollständige Zeichenketten
- nicht abgeschlossene Blockkommentare

Der Lexer versucht anschließend, den Tokenstrom möglichst vollständig
fortzusetzen.

---

## Lexer als Quelltextanalysator

Der Lexer erzeugt nicht nur Token.

Er sammelt zusätzlich Informationen, die ausschließlich während der
lexikalischen Analyse objektiv erkannt werden können.

Beispiele:

- Tokenstrom
- Blockkommentare
- Compiler-Steuerkommentare

Weitere editorrelevante Informationen sollen ebenfalls bereits im Lexer
gewonnen werden, sofern sie ausschließlich dort eindeutig erkannt werden
können.

## Informationen möglichst früh gewinnen

Informationen, die in einer Compilerphase eindeutig erkannt werden können,
sollen bereits dort gewonnen und für spätere Phasen erhalten bleiben.

Sie sollen nicht später aus anderen Datenstrukturen rekonstruiert werden.

Beispiele:

- Token → Lexer
- Blockkommentare → Lexer
- Makroreferenzen → Präprozessor
- Sprachelemente → AST

# SourceValue

`SourceValue<T>` verbindet einen fachlichen Wert mit seiner Position im
Quelltext.

Es bildet die zentrale Verbindung zwischen Parser, AST und LSP.

Referenzimplementierung:
- `/src/server/core/sourceValue.ts`

---

## Motivation

Nicht jeder Bestandteil eines AST-Knotens besitzt eine Position im Quelltext.

Beispiel:

```pearl
MODULE Test;
```

Der AST-Knoten `ModuleNode` repräsentiert die gesamte Moduldeklaration.

Im Quelltext existieren jedoch zwei unterschiedliche Sprachelemente:

- `MODULE`
- `Test`

Beide benötigen

- Hover
- Go to Definition
- Semantic Tokens
- weitere Editorfunktionen

Ein einzelner `Location`-Eintrag im AST-Knoten wäre dafür ungeeignet.

---

## Positionen gehören zu Sprachelementen

Positionen gehören nicht zu AST-Knoten, sondern zu den tatsächlich im
Quelltext vorkommenden Sprachelementen.

Deshalb besitzt nicht der AST-Knoten eine Position, sondern jedes
`SourceValue`.

Beispiele:

- Schlüsselwörter
- Bezeichner
- Literale
- Operatoren (falls erforderlich)

Dadurch können Editorfunktionen einzelne Sprachelemente eines Knotens
unterscheiden.

---

## Syntax bleibt vollständig erhalten

Ein `SourceValue` enthält sowohl

- den fachlichen Wert
- die Position im Quelltext

Dadurch muss der Parser keine getrennten Datenstrukturen für Werte und
Quelltextpositionen verwalten.

---

## Grundlage für LSP-Funktionen

`SourceValue` bildet die Grundlage für

- Hover
- Go to Definition
- Peek Definition
- Semantic Tokens
- zukünftige Refactorings

Der AST beschreibt die syntaktische Struktur.

`SourceValue` beschreibt die einzelnen Sprachelemente innerhalb dieser
Struktur.

---

# Abstract Syntax Tree (AST)

Der Abstract Syntax Tree (AST) beschreibt ausschließlich die syntaktische
Struktur eines PEARL-Programms.

Er bildet die gemeinsame Grundlage für

- semantische Analyse
- Hover
- Go to Definition
- Folding
- weitere LSP-Funktionen

Referenzimplementierung:
- `/src/server/ast/astNode.ts`
- `/src/server/ast/astKind.ts`

---

## Syntax und Semantik trennen

Der AST beschreibt ausschließlich die erkannte Grammatik.

Er enthält insbesondere keine Informationen über

- Symbolauflösung
- Typen
- Sichtbarkeiten
- Verwendungen
- Gültigkeit eines Sprachkonstrukts

Diese Informationen werden ausschließlich in späteren Compilerphasen bestimmt.

Dadurch bleibt der AST unabhängig von der semantischen Analyse.

---

## AST-Knoten entsprechen Grammatikproduktionen

Jeder AST-Knoten repräsentiert genau eine Produktion der Grammatik.

Beispiele:

- `ModuleNode`
- `ProblemPartNode`
- `ProcedureNode`
- `TaskNode`

Der Aufbau des AST soll die Grammatik möglichst unmittelbar widerspiegeln.

Referenzimplementierung:
- `/src/server/ast/module/moduleNode.ts`

---

## AST-Knoten besitzen keine Quelltextposition

`AstNode` besitzt selbst bewusst keine eigene `Location`, die seine Position und Ausdehnung beschreibt.

Ein AST-Knoten beschreibt eine syntaktische Konstruktion.

Quelltextpositionen gehören dagegen ausschließlich zu den tatsächlich im
Quelltext vorkommenden Sprachelementen und werden deshalb durch
`SourceValue<T>` repräsentiert.

Dadurch bleibt die Zuordnung zwischen Sprachelement und Quelltext eindeutig.

Referenzimplementierung:
- `/src/server/ast/module/moduleNode.ts`

---

## AST-Knoten kennen ihre Kinder

Jeder AST-Knoten verwaltet ausschließlich seine unmittelbaren Kindknoten.

Die Baumstruktur entsteht durch explizites Einhängen der Kinder.

Dadurch bleibt die AST-Struktur unabhängig von späteren Compilerphasen.

---

## Sprachelemente werden durch SourceValue beschrieben

Alle im Quelltext vorkommenden Sprachelemente werden durch `SourceValue<T>`
repräsentiert.

Beispiele:

- Schlüsselwörter
- Bezeichner
- Literale

Ein `SourceValue` enthält

- den fachlichen Wert
- seine Position im Quelltext

Dadurch können mehrere Sprachelemente innerhalb desselben AST-Knotens
unabhängig voneinander verwendet werden.

AST-Knoten setzen sich aus mehreren `SourceValue`s sowie ihren Kindknoten
zusammen.

Beispiel:

```text
ModuleNode

    keyword : SourceValue<String>
    name    : SourceValue<String>
    modend  : SourceValue<String>
```

Dadurch spiegeln AST und Quelltext dieselbe Struktur wider.

Referenzimplementierung:
- `/src/server/core/sourceValue.ts`
- `/src/server/ast/module/moduleNode.ts`

---

## Lookup erfolgt im AST

Jeder AST-Knoten implementiert

```ts
lookupSourceValue(position: SourceOffset): AstLookupResult | undefined
```

`SourceOffset` enthält die URI der physischen Quelldatei und einen Offset
innerhalb dieser Datei. Ein gleich großer Offset in einer anderen Includedatei
ist **kein** gültiger Treffer. `SourceValue` und das Herkunfts-Mapping
ermöglichen diese quellbewusste Suche auch innerhalb eines gemeinsam
präprozessierten AST.

Diese Methode entscheidet

- welche `SourceValue`s zum Knoten gehören,
- welche Kindknoten durchsucht werden.

Dadurch bleibt das Wissen über die syntaktische Struktur vollständig im
jeweiligen AST-Knoten.

Referenzimplementierung:
- `/src/server/ast/module/moduleNode.ts`

---

## AstLookupResult

Ein `AstLookupResult` beschreibt das Ergebnis einer Positionssuche.

Er enthält

- den gefundenen AST-Knoten
- das zugehörige Sprachelement (`SourceValue`)

Dadurch können Editorfunktionen zwischen verschiedenen Sprachelementen
desselben Knotens unterscheiden.

Beispiel:

```pearl
MODULE Test;
```

liefert unterschiedliche Ergebnisse für

- `MODULE`
- `Test`

obwohl beide demselben `ModuleNode` angehören.

Referenzimplementierung:
- `/src/server/ast/astLookupResult.ts`

---

## Dokumentation gehört zum AST

Jeder AST-Knoten kann einen `DocumentationProvider` bereitstellen.

Der `DocumentationProvider`

- kennt ausschließlich seinen eigenen Knotentyp,
- kennt keine Kindknoten,
- erhält das `AstLookupResult`.

Die Suche nach dem passenden Sprachelement erfolgt vollständig durch den AST.

Dadurch bleiben Dokumentation und Baumstruktur sauber getrennt.

Referenzimplementierung:
- `/src/server/ast/astNode.ts`
- `/src/server/ast/module/moduleNode.ts`
- `/src/server/documentation/documentationProvider.ts`
- `/src/server/documentation/moduleDocumentationProvider.ts`

---

## AST als zentrale Infrastruktur

Der AST bildet die gemeinsame Infrastruktur für sämtliche höheren
Compiler- und Editorfunktionen.

Neue Sprachkonstrukte sollen deshalb möglichst ausschließlich

- einen Parser,
- einen AST-Knoten
- und gegebenenfalls einen `DocumentationProvider`

benötigen.

Vorhandene Infrastruktur wie

- Hover
- Go to Definition
- Folding

soll dadurch ohne Änderungen weiterverwendet werden.

---

## AST-Knoten sind weitgehend passiv

AST-Knoten speichern in erster Linie die syntaktische Struktur des Programms.

Sie enthalten nur solches Verhalten, das unmittelbar zu dieser Struktur gehört.

Beispiele:

- Verwaltung der Kindknoten
- Lookup von Sprachelementen
- Bereitstellung des DocumentationProviders

Semantische Analysen oder komplexe Auswertungen erfolgen dagegen in
separaten Visitoren oder Analysephasen.

# Language Server Protocol (LSP)

Der LSP bildet die Schnittstelle zwischen Editor und Compiler.

Seine Aufgabe besteht darin, Editoranfragen auf die internen Compilerstrukturen
abzubilden.

Der LSP enthält deshalb möglichst keine sprachspezifische Logik.

---

## Compiler als Grundlage des LSP

Der LSP arbeitet ausschließlich auf den Ergebnissen der Compilerphasen.

Insbesondere verwendet er

- AST
- Präprozessorinformationen
- Symboltabelle
- semantische Analyse

Dadurch existiert jede Sprachinformation nur an einer Stelle.

---

## Compilerphasen bleiben unabhängig

Die einzelnen Compilerphasen kennen den LSP nicht.

Insbesondere wissen

- Lexer
- Präprozessor
- Parser
- Semantik

nichts über Hover, Folding oder Go to Definition.

Der LSP greift ausschließlich lesend auf die Analyseergebnisse zu.

---

## Gemeinsame Infrastruktur

Möglichst viele LSP-Funktionen sollen dieselbe Infrastruktur verwenden.

Beispiele:

- Hover
- Go to Definition
- Peek Definition

verwenden dieselbe Positionssuche im AST.

Dadurch müssen neue Sprachelemente nur einmal in die gemeinsame
Infrastruktur integriert werden.

---

## Sprachelemente statt AST-Knoten

Editorfunktionen arbeiten auf Sprachelementen (`SourceValue`) und nicht auf
ganzen AST-Knoten.

Dadurch können unterschiedliche Bestandteile desselben AST-Knotens
unterschiedliche Informationen liefern.

Beispiel:

```pearl
MODULE Test;
```

liefert unterschiedliche Ergebnisse für

- `MODULE`
- `Test`

obwohl beide zum selben `ModuleNode` gehören.

---

## Hover

Für PEARL-Sprachelemente wird Hover über die Positionssuche im AST und
`DocumentationProvider` realisiert. Das Ergebnis wird als `AstLookupResult`
weitergegeben; ein Provider beschreibt dabei seine eigene AST-Struktur.

Präprozessorkonstrukte sind **keine AST-Knoten**. Ihre Hover-Informationen
werden aus den eigens erhaltenen Makroreferenzen bzw. Metadaten bedingter
Übersetzung gewonnen. Diese Erkennung muss vor einem irreführenden AST-Lookup
in den expandierten Text möglich sein.

Referenzimplementierungen:
- `/src/server/documentation/documentationProvider.ts`
- `/src/server/documentation/macroDocumentationProvider.ts`
- `/src/server/ast/astLookupResult.ts`
- `/src/server/server.ts`
---

## Go to Definition

Für normale PEARL-Sprachelemente nutzt die Navigation die AST-Positionssuche,
die Semantik und die Symbolbindung.

Für Makroverwendungen wird zuerst die vom Präprozessor überlieferte
`MacroReference` ausgewertet. Ihre originale Verwendungsposition kann sonst
mit einem ganz anderen, aus der Makroexpansion entstandenen AST-Sprachelement
zusammenfallen. Erst wenn keine Präprozessorreferenz zutrifft, greift die
semantische Navigation.

Referenzimplementierungen:
- `/src/server/ast/astLookupResult.ts`
- `/src/server/preproc/macroReference.ts`
- `/src/server/server.ts`
---

## Folding

Folding hat zwei voneinander getrennte Informationsquellen:

- **Physische Quelltextstruktur:** Mehrzeilige Blockkommentare und die
  syntaktische Schachtelung von `#ifdef`, `#ifndef`, `#else`, `#endif`
  sowie `#IF`, `#IFDEF`, `#IFUDEF`, `#ELSE`, `#FIN`
  werden lexikalisch aus dem *geöffneten Dokument* ermittelt, unabhängig
  von einer Übersetzungseinheit, der Makroauswertung oder einem ausgewählten
  Include-Vorkommen. Das funktioniert bereits vor Abschluss einer Analyse.
- **AST-Struktur:** Sprachkonstrukte wie Prozeduren werden aus dem AST
  ergänzt, sofern ein gültiger Analysekontext vorliegt. Bei einer mehrfach
  eingebundenen Datei muss dafür das konkrete Include-Vorkommen bekannt sein.

  Mehrzeilige `STRUCT [...]`-Typen (`TYPE`, `DCL` und verschachtelte
  Strukturen) liefern ebenfalls AST-Faltungsbereiche. `StructTypeParser`
  bewahrt dafür neben dem `STRUCT`-Schlüsselwort auch die Originalposition
  der schließenden `]` als `SourceValue` auf; `StructTypeNode` erzeugt den
  Faltungsbereich nur, wenn beide Grenzen zur angefragten `Source` gehören.
  Ohne schließende Klammer oder bei inaktiver Expansion entsteht keine
  AST-Faltungsregion. Ein Include-Guard bleibt unabhängig davon physisch
  faltbar.

Die Bedingungsauswertung eines Include-Guards beeinflusst die Abdunklung,
**nicht** die Faltbarkeit seiner Direktiven. Für die physischen Bereiche
wird die bereits vorhandene `Lexer`-Infrastruktur verwendet; es gibt keinen
zweiten Parserlauf. Beide Arten von Faltungsbereichen werden auf die
Originalpositionen abgebildet und vor der LSP-Antwort dedupliziert.

Eine Folding-Anfrage darf nicht allein wegen eines fehlenden
`AnalysisResult` oder einer fehlenden CodeLens-Auswahl mit `[]`
beantwortet werden. Der Folding-Refresh wird weiterhin benötigt, wenn
nachträglich kontextabhängige AST-Bereiche hinzukommen.

---

## Positionen

Alle an den Editor zurückgegebenen Positionen beziehen sich auf den
ursprünglichen Quelltext.

Vor der Übergabe an den LSP werden Positionen deshalb gegebenenfalls über
das Source-Mapping auf ihre Ursprungsdatei zurückgeführt.

Dadurch arbeiten sämtliche Editorfunktionen auf dem Quelltext, den der
Benutzer tatsächlich bearbeitet.

---

## LSP-spezifische Hilfsklassen

Die Umwandlung zwischen Compilerdatenstrukturen und LSP-Datenstrukturen
erfolgt in eigenen Mapper-Klassen.

Beispiele:

- `DiagnosticMapper`
- `LspLocationMapper`

Dadurch bleiben Compiler und LSP sauber voneinander getrennt.

---

## Editorfunktionen entstehen aus Compilerinformationen

Neue LSP-Funktionen sollen nach Möglichkeit ausschließlich vorhandene
Compilerinformationen verwenden.

Beispiele:

- Hover → AST/DocumentationProvider oder Präprozessormetadaten
- Go to Definition → Symbolbindung oder Makroreferenzen
- Folding → AST, Originalkommentare und Präprozessorinformationen
- Semantic Tokens → AST und Semantik

Es sollen keine editor­spezifischen Parallelstrukturen aufgebaut werden.

---

## Compiler und LSP gemeinsam entwickeln

Die Architektur des Compilers wird bewusst so gestaltet, dass sie
Editorfunktionen unterstützt.

Umgekehrt sollen neue LSP-Funktionen möglichst ohne Änderungen an den
Compilerphasen realisierbar sein.

Compiler und LSP werden daher nicht als zwei getrennte Systeme betrachtet,
sondern als zwei unterschiedliche Sichten auf dieselbe Programmanalyse.

# Analyseverwaltung und Open Folder (Dev_0_3)

## Übersetzungseinheiten statt isolierter Includes

Eine **Übersetzungseinheit** beginnt bei einer vollständigen PEARL-Hauptdatei.
Sie wird als Ganzes vorverarbeitet, geparst und semantisch analysiert.
Includedateien sind Teile dieser Übersetzungseinheit; sie benötigen weder
einen künstlichen `MODULE`-/`PROBLEM`-Rahmen noch einen eigenen Fragmentparser.
Die Compilerpipeline bleibt unabhängig davon, ob die Analyse durch „Open File“
oder durch einen geöffneten Ordner ausgelöst wurde.

`Validator.analyze()` liefert ein `AnalysisResult` mit `rootAnalysis`,
aggregierten Problemen und Präprozessorinformationen sowie den tatsächlich
aktiven Includes (`includedSourceUris`). Die derzeitige `files`-Zuordnung
enthält im regulären Validatorlauf eine `Analysis` für die Hauptdatei; sie
ist **keine** eigene AST- oder Semantikanalyse je Include-Datei. Die
physische Herkunft eingebundener Sprachelemente wird durch das bestehende
Source-Mapping erhalten.

Referenzimplementierungen:
- `/src/server/validation/validator.ts`
- `/src/server/validation/analysis.ts`
- `/src/server/validation/analysisResult.ts`

---

## Verantwortlichkeiten der Infrastruktur

Die Verwaltung von Analyseergebnissen, Dateibeziehungen und LSP-Darstellung
ist getrennt:

- **`DocumentRegistry`** stellt offene Editor-Dokumente und bei Bedarf Dateien
  vom Dateisystem bereit. Sie verwaltet Analyseergebnisse pro Hauptdatei,
  Versionen, aktive Include-Abhängigkeiten, Invalidierung und die Auswahl des
  semantischen Include-Kontexts.
- **`FolderTranslationUnitIndex`** erkennt vollständige `.P`-Hauptdateien
  in den vom `WorkspaceManager` gelieferten Ordnern bis zur je Ordner
  konfigurierten rekursiven Suchtiefe. Er untersucht weder PEARL-Grammatik
  noch Include-Anweisungen und besitzt keine Analyseergebnisse.
- **`DiagnosticPublicationManager`** verwaltet die an den Editor gemeldeten
  Diagnosen getrennt nach Übersetzungseinheit und physischer Quelldatei.
  Seine Aufgabe ist Veröffentlichung, nicht syntaktische oder semantische
  Analyse.
- **`server.ts`** verbindet diese Komponenten mit dem LSP-Lebenszyklus.
  Compilerphasen und AST kennen weder Workspace-Ordner noch CodeLens oder
  die Darstellung von Diagnosen.

Eine zusätzliche, parallele Compilerpipeline für Includedateien oder eine
zweite unabhängige Analyseverwaltung darf daraus nicht entstehen.

Referenzimplementierungen:
- `/src/server/utility/documentRegistry.ts`
- `/src/server/utility/folderTranslationUnitIndex.ts`
- `/src/server/utility/workspace.ts`
- `/src/server/lsp/diagnosticPublicationManager.ts`
- `/src/server/server.ts`

---

## Analyseplanung der Übersetzungseinheiten (AnalysisScheduler)

Der LSP besitzt einen zentralen `AnalysisScheduler` für vollständige
Übersetzungseinheiten. Die Ausführung eines Auftrags wird über eine
`AnalysisRequest` beschrieben (Hauptdatei-URI, Anforderungskennung, Auslöser,
Priorität). **Die `DocumentRegistry` bleibt alleinige Instanz für aktive
Übersetzungseinheiten, Include-Abhängigkeiten, Dokumentversionen und
Gültigkeit von Analyseergebnissen.** Der Scheduler speichert lediglich noch
nicht ausgeführte Aufträge, keine ASTs oder Compilerergebnisse.

- Jede Anforderung wird **vor dem Einreihen** durch
  `DocumentRegistry.beginAnalysis()` gekennzeichnet. So kann ein neuer Auftrag
  auch eine bereits gestartete, aber noch nicht übernommene Analyse überholen.
  `isCurrentAnalysis()` bleibt die maßgebliche Prüfung vor der Ausführung und
  vor der Ergebnisübernahme.
- Für eine Hauptdatei existiert höchstens **ein ausstehender Auftrag**.
  Spätere Anforderungen ersetzen die ältere Warteschlangenposition; die
  höchste vorhandene Priorität (`interactive` vor `background`) bleibt erhalten.
  Eine bereits laufende synchrone Analyse lässt sich dadurch nicht abbrechen.
- Änderungen während der Eingabe werden mit einer kurzen, nachlaufenden
  Wartezeit gebündelt (derzeit 200 ms). Die Invalidierung betroffener Analysen
  erfolgt dagegen **sofort** und niemals erst nach Ablauf des Debounce-Timers.
  Workspace-Scans, Dateiwächter und Konfigurationsänderungen erzeugen selbst
  keinen neuen Eingabe-Timer. Steht für dieselbe Hauptdatei bereits ein
  interaktiver Auftrag an, kann dessen Debounce-Fenster erhalten bleiben.
- Interaktive Aufträge werden vor Hintergrundaufträgen ausgeführt. Ein
  interaktiver Auftrag in seiner Debounce-Phase verhindert, dass unmittelbar
  vorher ein möglicherweise lang laufender Hintergrundauftrag beginnt.
- Der Scheduler führt derzeit **höchstens einen Analyseauftrag zur gleichen
  Zeit** aus und gibt zwischen Übersetzungseinheiten an den Node.js-Event-Loop
  zurück. Der lokale Executor führt `Validator.analyze()` weiterhin im
  Hauptthread aus. Innerhalb dieses synchronen CPU-Anteils bleibt der
  Hauptthread blockiert. Echte CPU-Parallelität und die sofortige Bearbeitung
  von CodeLens-Anfragen während eines Validatorlaufs sind damit noch nicht
  erreicht.
- Beim Schließen oder Entfernen einer Übersetzungseinheit werden ausstehende
  Aufträge entfernt; eine bereits laufende Analyse wird zusätzlich über die
  Anforderungskennung bei der Ergebnisübernahme abgewiesen.

Die Ausführung wird über einen `AnalysisExecutor` vom Scheduling getrennt.
Weder Executor noch Scheduler dürfen eigene semantische Analyseergebnisse
verwalten oder den Präprozessor und Includedateien als selbständige
Übersetzungseinheiten neu interpretieren. Ein Worker-Executor darf diese
Abstraktion später ergänzen.

Referenzimplementierungen:
- `/src/server/utility/analysisScheduler.ts`
- `/src/server/utility/analysisExecutor.ts`
- `/src/server/utility/localAnalysisExecutor.ts`
- `/src/server/utility/documentRegistry.ts`
- `/src/server/server.ts`

---

## Ausführung der Analyse (AnalysisExecutor)

Die **Analyseplanung** (`AnalysisScheduler`) und die **Durchführung der
Compilerpipeline** (`AnalysisExecutor`) haben unterschiedliche Aufgaben:

- Der Scheduler hält nur ausstehende `AnalysisRequest`s vor und bestimmt ihre
  Reihenfolge. Er kennt keine Compilerinstanz, Source-Mappings oder ASTs.
- `server.ts` ermittelt **erst beim Start des Auftrags** den aktuellen Snapshot
  der PEARL-Hauptdatei und die zugehörigen Einstellungen. Die
  `AnalysisExecutionInput` enthält URI, Sprachkennung, Version und vollständigen
  Text der Hauptdatei sowie eine Kopie der Einstellungen einschließlich der
  Makrodefinitionen. Die ursprüngliche `AnalysisRequest` mit `requestId`
  verbleibt in der LSP-Orchestrierung.
- `LocalAnalysisExecutor` erstellt aus diesem Snapshot ein `TextDocument`
  und delegiert an die bestehende `Validator.analyze()`-Pipeline. Er verwaltet
  weder `DocumentRegistry` noch Diagnosen oder LSP-Anfragen. Die bestehende
  Validatorinstanz verwendet für die Include-Auflösung weiterhin die vom LSP
  bereitgestellte `DocumentRegistry`.
- Der Executor liefert ein `AnalysisResult`, **ohne es selbst zu registrieren**.
  Ausschließlich `server.ts` prüft nach der Rückkehr Dokumentversion und
  `DocumentRegistry.isCurrentAnalysis()`, übernimmt gültige Ergebnisse in die
  Registry und stößt Diagnoseveröffentlichung sowie LSP-Refreshes an.
- Die lokale Ausführung bewahrt das bisherige Zeitverhalten: Der CPU-intensive
  Teil von `Validator.analyze()` beginnt bereits beim Executor-Aufruf. Der
  Executor führt derzeit keine Hintergrundarbeit aus und erzeugt keine
  zusätzlichen nebenläufigen Analysen.

Der Hauptdatei-Snapshot ist **noch kein vollständiger Snapshot der
Übersetzungseinheit**: Der Präprozessor kann verschachtelte Includes auflösen,
auch aus ungespeicherten Editordokumenten. Bevor ein Worker-Executor eingeführt
werden kann, muss ein konsistentes, vom LSP-Lebenszyklus unabhängiges Modell für
alle hierfür benötigten Quelltexte geschaffen werden. Auch `AnalysisResult`
ist ein klassenbasiertes Objekt mit AST, `Source`, `SourceValue` und weiteren
Indizes; die Übertragung über Threadgrenzen muss vorab explizit definiert
werden. Eine stillschweigende `structuredClone()`-Übertragung ist **keine**
Architekturentscheidung.

Referenzimplementierungen:
- `/src/server/utility/analysisExecutor.ts`
- `/src/server/utility/localAnalysisExecutor.ts`
- `/src/server/server.ts`

---

## Quelltextzugang und Snapshot-Vertrag (Vorbereitung für Worker)

Der Präprozessor hängt für `#include` nicht mehr vom konkreten
`DocumentRegistry`-Typ ab, sondern vom kleinen, **nur lesenden**
`IncludeSourceResolver`. Er benötigt ausschließlich `resolveInclude()` und
(optional für ältere Testdoubles) `resolveIncludeUri()`. Der lokale
`DocumentRegistry` erfüllt diesen Vertrag strukturell und bleibt für die
Editor-/Dateisystemauflösung sowie Cache-Invalidierung zuständig. Im
Präprozessor werden keine Include-Beziehungen in der Registry registriert;
aktive Includes, fehlgeschlagene Zielpfade und wiederholte Include-Vorkommen
werden wie bisher pro Analyselauf gesammelt und erst nach gültigem Abschluss
in `DocumentRegistry` übernommen.

Für eine spätere isolierte Ausführung sind datenbasierte Verträge definiert:

- `AnalysisSourceSnapshot` enthält physische URI, Sprachkennung, Version und
  den vollständigen Text. `AnalysisExecutionInput.source` ist weiterhin der
  Snapshot der Hauptdatei.
- `AnalysisIncludeSourceSnapshotSet` umfasst die erfassten weiteren
  physischen Quellen und `AnalysisIncludeResolutionSnapshot`-Einträge.
  Ein Lookup-Schlüssel besteht aus **URI der jeweils inkludierenden Datei und
  bereits makroexpandiertem Include-Pfad**; das Ergebnis enthält die Ziel-URI
  und den Status `found`. Auch fehlende Dateien behalten so ihren Zielpfad
  für File-Watches. Gleiche physische URIs dürfen innerhalb eines Laufs nicht
  mit widersprüchlichen Inhalten oder Versionen auftreten.
- `SnapshotIncludeSourceResolver` kann diese Daten ohne Dateisystem- oder
  Editorzugriff synchron an den unveränderten Präprozessor zurückgeben.
  Unbekannte Lookups und unvollständige Snapshots sind **Fehler**, nicht
  stillschweigend fehlende Includes. Der Resolver ist keine zweite Registry.
- `AnalysisExecutionInput.includeSnapshots` ist zunächst **optional**.
  Solange es fehlt, verwendet `LocalAnalysisExecutor` weiter den lokalen
  `DocumentRegistry` über den Validator. Liegt es vor, übergibt der Executor
  den Snapshot-Resolver explizit an `Validator.analyze()`.

Die vollständige **Snapshot-Erfassung** erfolgt über den
`AnalysisSnapshotCollector` mit einem aufzeichnenden `IncludeSourceResolver`:

- Der Collector führt die gemeinsame **externe Präprozessorphase** aus,
  mit denselben vordefinierten Makros wie der Validator
  (`createPredefinedMacroTable`). Seit 08e.5 folgt bei möglichem internem
  INCLUDE der identische erste Compilerdurchlauf. Es gibt weder eine zweite
  Präprozessorimplementierung noch eine spekulative statische Include-Suche.
  Nur tatsächlich ausgeführte Lookups, einschließlich verschachtelter,
  wiederholter und fehlgeschlagener Includes, werden aufgezeichnet; inaktive
  Zweige erzeugen in ihrer jeweiligen Präprozessorphase keine Auflösungseinträge.
- `SnapshotSourceProvider` ist eine ausschließlich für die **Erfassung**
  verwendete, lesende Ergänzung des Compiler-Vertrags um URI-Lookup und
  Dokumentversion. Der `DocumentRegistry` erfüllt sie strukturell. Eine
  erfolgreich gelesene physische Quelle wird innerhalb eines Snapshots nur
  einmal mit URI, Sprachkennung, Version und Text gespeichert. Widersprüche
  bei wiederholten Zugriffen führen zu einem Abbruch des Erfassungsversuchs.
- Unmittelbar nach der Erfassung und vor der Ergebnisübernahme vergleicht
  `changedSources()` die gespeicherten Versionen **und vollständigen Texte**
  mit der aktuellen Dokumentquelle. Bei diskbasierten Dateien genügt Version
  `0` nicht. Auch verschwundene und neu entstandene Include-Ziele sowie
  geänderte Pfadauflösungen werden geprüft.
- `server.ts` startet `LocalAnalysisExecutor` jetzt mit den aufgezeichneten
  `includeSnapshots`. Nur dort entscheidet die Orchestrierung, ob ein
  Ergebnis gültig ist. Bei veränderten Quellen invalidiert sie über die
  `DocumentRegistry` und stellt neue Scheduler-Aufträge ein. Scheduler,
  Executor und Collector besitzen **keine zweite Ergebnisverwaltung**.
- Der Snapshot-Resolver gibt gespeicherte Quellen unverändert an den
  Präprozessor zurück. Wiederholte Include-Ausführungen behalten ihre
  unterschiedlichen `IncludeOccurrence`s und Source-Mappings. Unbekannte
  Lookups bleiben harte Fehler statt fiktiv fehlender Dateien.

Der lokale Pfad führt damit den externen Präprozessor (und seit 08e.5 bei
möglichen internen Includes auch den ersten Compilerdurchlauf) zunächst zur
**Erfassung** und anschließend in der vollständigen Compilerpipeline noch
einmal aus. Dieser
zusätzliche synchrone Aufwand ist vorerst bewusst akzeptiert, wird im
AnalysisTrace als `snapshotCaptureMs` gesondert ausgewiesen und ersetzt noch
**keine Worker-Isolation**. Insbesondere bleibt die Event-Loop während des
Erfassungsdurchlaufs blockiert. Die getrennte Executor-Schnittstelle ermöglicht
später den Austausch gegen eine Worker-Ausführung, ohne diese Zuständigkeiten
oder die Compilerpipeline zu verschieben.

Der Snapshot-Vertrag beschreibt **Eingaben**, nicht den vollständigen
Rücktransport von `AnalysisResult`. Eine erste, getrennte Transportschicht
für `Source`, `SourceValue`, AST und `SemanticContext` ist unten dokumentiert.
Der vollständige `AnalysisResult`-Transport muss vor Einführung von Worker-Threads
noch ergänzt und integriert werden.
Die Source-Mapping-Semantik der Compilerpipeline bleibt unverändert.

Referenzimplementierungen:
- `/src/server/preproc/includeSourceResolver.ts`
- `/src/server/preproc/preprocessorContext.ts`
- `/src/server/utility/analysisSourceSnapshot.ts`
- `/src/server/utility/snapshotIncludeSourceResolver.ts`
- `/src/server/utility/analysisSnapshotCollector.ts`
- `/src/server/preproc/createPredefinedMacroTable.ts`
- `/src/server/utility/analysisExecutor.ts`
- `/src/server/utility/localAnalysisExecutor.ts`
- `/src/server/validation/validator.ts`

---

## Rücktransport von Analyseergebnissen: Identitätsgraph (Worker-Vorbereitung)

`AnalysisResult` darf **nicht** als gewöhnliches Objekt per `structuredClone()`
oder `postMessage()` in die `DocumentRegistry` übernommen werden. Der
Compiler liefert aktive Klassenobjekte und Identitätsbeziehungen:

- `AnalysisResult` enthält `Analysis`, `ProblemCollection`, Makro- und
  Include-Metadaten sowie die `files`-Map. Der Hauptthread verwendet u. a.
  `hasErrors()`, `getFile()`, `lookupMacro()` und die Methoden der untergeordneten
  Objekte.
- AST-Knoten sind konkrete `AstNode`-Unterklassen. `parent`,
  `lookupSourceValue()`, `documentationProvider()` und Folding-Methoden
  müssen erhalten bleiben. Die Knotenidentität wird auch in semantischen
  Maps verwendet.
- `SemanticContext.bindings`, `expressionTypes`, weitere semantische Maps,
  `SymbolReferenceResolutionIndex` und `SymbolOccurrenceIndex` referenzieren
  **konkrete** `AstNode`-/`SourceValue`-/Symbolinstanzen, nicht bloß deren
  Namen oder physische Offsets. Wiederholte Makro- und Include-Ausführungen
  können dieselbe physische Position besitzen, aber unterschiedliche
  lexikalische Identitäten darstellen.
- `Location.source` referenziert eine konkrete `Source`-Instanz. Eine
  `ExpandedSource` enthält Fragmente mit eigenen Ursprungsquellen,
  `MacroSource` einen Aufruf-Anker; `mapLocation()` und `mapLocations()` müssen
  transitive Herkunft und Objektidentität erhalten. **URI ist kein
  Objektidentifikator**: wiederholt inkludierte Dateien können mehrere
  `FileSource`-Instanzen mit gleicher URI erzeugen.
- Einige Indizes (`Analysis.callSignatures`, `Analysis.callSignatureHelp`,
  `Analysis.blockComments`) werden absichtlich **lazy** aus AST und Semantik
  erzeugt. Diese Caches sind keine primären Compilerergebnisse.

### Expliziter Transport statt generischem Prototype-Patching

Der Rücktransport wird **schrittweise als versionierter, datenbasierter
Identitätsgraph** definiert. Auf dem Draht werden Referenzen durch lokale IDs
beschrieben; auf der Empfängerseite müssen die Originalklassen über ihre
fachlichen Konstruktoren bzw. explizite Rehydrationsfabriken entstehen.
Weder `Object.setPrototypeOf()` für beliebige geklonte Objekte noch ein
rekursiver, reflektionsbasierter Serializer für alle Compilerklassen ist
zulässig. Der Transport gehört ausschließlich zur technischen
Compiler-/Worker-Grenze; er darf weder den AST noch LSP-Provider um zusätzliche
Persistenzzustände erweitern.

**Erste implementierte Schicht:**

- `SourceGraphWire` (Version 2 seit 08e.1) kodiert `FileSource`,
  `MacroSource`, `ExpandedSource`, abgeschlossene `CompilerSource` und deren
  Ursprungsfragmente. Quellinstanzen
  besitzen pro Nachricht eine eigene numerische ID. `SourceGraphEncoder`
  wird für alle von einem Ergebnis referenzierten Quellen **gemeinsam**
  verwendet; sonst würden identische Objekte getrennt wiederhergestellt.
- `SourceLocationWire` speichert Quell-ID und Start-/End-Offset. Der Decoder
  erzeugt echte Source-Klassen, prüft unbekannte/zyklische Referenzen,
  ungültige Bereiche und inkonsistente direkte Fragmente. `ExpandedSource`
  und `MacroSource` stellen hierfür ausschließlich lesende Zugriffe auf ihre
  Ursprungsinformationen bereit; das fachliche Mapping bleibt unverändert.
- `SourceValueGraphWire` führt ein **separates** Identitätsregister für
  `SourceValue`. Zwei Werte mit gleichem Text und gleicher Location sind
  nicht automatisch dieselbe Instanz. Beide Locations (`location` und
  `lexicalLocation`) verwenden dieselben `SourceGraph`-IDs. Unterstützt
  werden derzeit skalare Werte einschließlich als Dezimaltext kodiertem
  `bigint`; andere Nutzlasten werden ausdrücklich abgewiesen.
- Beide Drahtformate enthalten nur übertragbare Daten, keine Methoden oder
  Compilerobjekte. Ihre IDs gelten nur innerhalb **eines** Transportvorgangs
  und dürfen nicht als Cache-Schlüssel über Analysen hinweg dienen.

**Zweite implementierte Schicht: AST-Knotengraph (Version 2)**

- `AstGraphWire` transportiert die konkrete `AstKind`-Variante, eine pro
  Analyse lokale Knoten-ID und ausschließlich explizit deklarierte
  Konstruktorargumente. Die 105 aktuell vorhandenen **konkreten AST-Klassen**
  werden über ihre Originalkonstruktoren wiederhergestellt; damit bleiben
  `documentationProvider()`, `lookupSourceValue()`, Folding und `dumpLabel()`
  als echte Klassenmethoden erhalten.
- `AstGraphEncoder` verwendet denselben `SourceValueGraphEncoder`, den später
  auch der Semantiktransport verwenden soll. `SourceValue`-Referenzen erhalten
  also gemeinsame IDs. AST-Knoten-IDs werden für semantische Verweise zur
  Verfügung gestellt, unabhängig von Kind, Text oder Quelltextposition.
- Die veränderlichen AST-Bestandteile von `TranslationUnitNode`, `ModuleNode`,
  `ProblemPartNode` und `SystemPartNode` werden gesondert erfasst und über
  die bestehenden `addChild()`-/`adopt()`-Methoden rekonstruiert.
  Elternzeiger entstehen über die **originalen Konstruktoren** und diese
  bestehenden Methoden, nicht durch nachträgliches Kopieren von `parent`.
- Verschachtelte fachliche Record- und Variantentypen (z. B.
  `ConstantFixedFactorOperand` und `InitElementValue`) besitzen explizite
  Drahtrepräsentationen. Der Decoder prüft Version, Feldanzahl,
  Referenz-IDs und Zyklen. Nicht unterstützte `AstKind`-Werte werden
  ausdrücklich abgewiesen.
- Die expliziten Klassenzweige in `astGraphTransport.ts` werden durch
  `utility/transport/tools/generateAstGraphTransport.cjs` **nur zur
  Entwicklungszeit** aus den AST-Konstruktorsignaturen erzeugt. Der Generator
  prüft neue Instanzfelder auf Abdeckung. Im laufenden LSP findet weder
  Typreflexion noch generische Klassenserialisierung statt. Bei Änderungen
  an den AST-Klassen muss der Transport regeneriert und getestet werden.

**Dritte implementierte Schicht: Semantischer Identitätsgraph (Version 1)**

- `SemanticGraphWire` kombiniert einen `AstGraphWire` mit eigenen ID-Tabellen
  für `SemanticSymbol`, `SemanticType` und `SymbolReference`. Symbolnamen,
  Definitionen, Strukturkomponenten und AST-Referenzen verwenden **dieselben**
  `SourceValue`- und AST-IDs wie der Syntaxbaum. Gleich geschriebene Namen
  an derselben physischen Position bleiben unterschiedliche Objekte.
- Die konkreten `SymbolKind`- und `SemanticTypeKind`-Varianten werden mit
  ausdrücklich beschriebenen Feldern übertragen. Benannte und rekursive
  Typbeziehungen, Strukturkomponenten, Array-Grenzen, `REF`-Invarianz und
  Prozedursignaturen bleiben erhalten. Der Encoder weist neue, noch nicht
  erfasste Felder an Symbolen und Typen ausdrücklich zurück; eine Erweiterung
  der Fachmodelle erfordert daher eine Anpassung des Transportvertrags.
  Symbole und semantische Typen sind
  fachlich reine Datenobjekte: Ihre Identität wird beim Dekodieren durch
  **einmalig angelegte Datensätze**, nicht durch Klassen-Prototyp-Patching,
  erhalten. Die `SemanticContext`-Klasse selbst wird regulär konstruiert.
- `SemanticContextWire` enthält Bindungen, Typdefinitionen, Ausdruckstypen,
  Konstanten/Initialisierungen, Konfigurationen, semantische Diagnosen,
  lokale SPC-Relationen, Builtin-Bindungen, Schutzinformationen und
  Verwendungsinformationen. `bigint` wird als validierter Dezimaltext
  übertragen. Built-ins werden anhand ihres Namens **aus dem bestehenden
  RTOS-UH-Katalog** rekonstruiert; unbekannte Einträge sind Fehler.
- Wahlweise enthält der Transport die Primärdaten von
  `SymbolReferenceIndex` und `SymbolReferenceResolutionIndex`. Die Klassen
  werden über ihre **vorhandenen Konstruktoren** rekonstruiert.
  `SymbolOccurrenceIndex` wird daraus und aus dem `SemanticContext` neu
  berechnet, statt dessen private Lookup-Caches zu übertragen.
  `SymbolUsageIndex` erhält dasselbe Referenz-ID-Register, damit die
  referenzierten Vorkommen in allen Indizes dieselben Instanzen sind.
- Der Transport bleibt **außerhalb** des laufenden LSP-Pfads. Weder
  Compilerobjekte noch LSP-Provider werden zur Serialisierung verändert.

**Vierte implementierte Schicht: vollständiges `AnalysisResult`-Objekt (Version 1)**

- `AnalysisResultWire` fasst den gemeinsam aufgebauten semantischen Graphen
  und die restlichen Analysefelder zusammen. Pro `Analysis` werden AST-Wurzel,
  physische Source und `SemanticContext`/Referenzindizes mit **IDs aus derselben
  Sitzung** referenziert. `decodeSemanticGraphBundle()` rekonstruiert mehrere
  Kontexte in einer einzigen Decoder-Sitzung. Mehrere Analysen dürfen deshalb
  dieselben AST-, SourceValue-, Symbol- und Typobjekte teilen, ohne beim
  Dekodieren unbeabsichtigt Kopien zu erhalten.
- Tokens werden mit ihren Quell-Locations explizit transportiert. Der Decoder
  verwendet `createToken()` und `createCommentToken()`; so bleibt insbesondere
  die Methode `CommentToken.compilerOption()` verfügbar. Geteilte Tokenobjekte
  aus `tokens` und `activeBlockComments` erhalten gemeinsame IDs.
- Diagnosen einschließlich Severity, Code, Tags und Include-Vorkommens-ID
  werden wieder mit den `Problem`-Fabriken erstellt und in echte
  `ProblemCollection`s eingefügt. Die globale Problemsammlung und die
  Analysesammlungen behalten durch **ein gemeinsames Problem-ID-Register**
  die Identität gemeinsam referenzierter Probleme.
- Makrodefinitionen und -referenzen bekommen eigene ID-Register. Dadurch
  bleiben Definitionen auch nach `#undef`, erneutem `#define` sowie bei
  `#ifdef` mit gleichnamigen, aber verschiedenen Definitionen unterscheidbar.
  `MacroOccurrenceIndex` wird aus den Originaldaten neu aufgebaut.
  `PreprocessorConditionalBlock` und dessen Collection werden mit ihren
  normalen Konstruktoren wiederhergestellt.
- Include-Vorkommen erhalten ihre Ausführungsidentität, Pfadkette,
  Expansionsspanne und (wenn vorhanden) den Verweis auf **die konkrete**
  Source-Instanz. Aktive und beobachtete Include-URIs, Source-Highlights und
  deren `SourceValue`-Referenzen werden ebenfalls übernommen.
- Das `AnalysisResult` wird durch `AnalysisResult.rehydrate()` aus validierten,
  konstruierten Bestandteilen aufgebaut. Diese Fabrik übernimmt anders als
  `create()` die globalen Problemsammlungen und Makroreferenzen explizit,
  statt sie nur anhand der einzelnen Analysen erneut zu sammeln.
  Die bestehenden Lazy-Caches für Signaturen und Blockkommentare werden
  ausdrücklich **nicht** serialisiert; ihre bisherigen Getter erzeugen sie
  nach dem Transport bei Bedarf neu.
- Der Encoder weist neue, unbekannte Felder an `AnalysisResult`, `Analysis`,
  Problemen, Tokens, Makrodefinitionen/-referenzen, Präprozessorbedingungen,
  Include-Vorkommen und Source-Highlights zurück. Neue Compilerzustände
  müssen bewusst dem versionierten Transport hinzugefügt werden.
- `encodeAnalysisResult()`/`decodeAnalysisResult()` sind der einzige
  vorgesehene vollständige Transportpfad. Die bestehenden einzelnen
  Graphtransporte bleiben eigenständige, testbare Bausteine.

**Validierung und Grenze zum Worker:**

- Echte Validatorergebnisse wurden über `structuredClone()` und den
  vollständigen Roundtrip geprüft: AST, Bindungen, Probleme, Makros,
  verschachtelte/wiederholte Includes, Quell-IDs, Highlights und mehrere
  Analysen mit gemeinsam verwendeten Objekten. Die bereits vorhandenen
  Tests für die einzelnen Teiltransporte bleiben gültig.
- Große synthetische Übersetzungseinheiten (`STRESS_01` und `STRESS_15`)
  wurden erfolgreich rekonstituiert. Der Decoder ist aber **synchron** und
  kostet bei großen ASTs messbar Zeit. Vor produktivem Workerbetrieb müssen
  deshalb auch die Auswirkungen der Rehydration auf die Reaktionsfähigkeit
  des LSP-Hauptthreads gemessen werden; ein Worker beschleunigt nicht
  automatisch jeden Schritt der Gesamtkette.
- Ein **LSP-Provider-Paritätstest** vergleicht echte Validator-Ergebnisse
  vor und nach `encodeAnalysisResult()` / `structuredClone()` /
  `decodeAnalysisResult()` über die vorhandenen Provider und eine reale
  `DocumentRegistry` mit reproduzierbaren In-Memory-Dokumenten. Abgedeckt
  sind AST-Hover, Definitionen, Referenzen (inklusive Makros),
  Präprozessor-Hover, Folding, Signature Help, Diagnose-Mapping und
  -Veröffentlichung, semantische Tokens sowie Include-Kontextoptionen und
  -auswahl. Zwei Übersetzungseinheiten mit insgesamt drei Einbindungen
  derselben Datei prüfen auch unterschiedliche `#ifndef`-Ausführungen.
  Jede Prüfung verlangt sinnvolle Nicht-Leer-Ergebnisse; identische leere
  Antworten gelten nicht als hinreichender Nachweis.
  Diese Tests verwenden die **Produktions-Provider-Bausteine**, jedoch
  noch keine echte LSP-Verbindung und keine Worker-Threads. Sie belegen
  Verhalten unter den getesteten Eingaben, keine vollständige
  Serialisierbarkeit aller zukünftigen Compilerzustände.
- Der **LSP-Hauptpfad bleibt unverändert**: `LocalAnalysisExecutor` liefert
  bis zur gesonderten Worker-Integration weiterhin die ursprünglichen
  Live-Klassenobjekte, nicht einen Roundtrip-Clone. Vor einer Umschaltung
  ist nach den Provider-Paritätstests noch eine Integration an der
  tatsächlichen LSP-Verbindung sowie eine Reaktionszeitmessung mit
  asynchronem Worker und synchroner Dekodierung erforderlich.
- Ein zukünftiger `WorkerExecutor` darf nur vollständig rekonstruierte
  `AnalysisResult`-Objekte zurückgeben. `AnalysisScheduler`,
  `AnalysisSnapshotCollector` und `DocumentRegistry` bleiben unverändert
  für Auftragsplanung, konsistente Eingaben und Ergebnisgültigkeit zuständig.
  Worker publizieren keine LSP-Diagnosen und verwalten keine Include-Kontexte.

Die Transportobjekte sind **keine neuen fachlichen Compilerrepräsentationen**.
Sie bilden ausschließlich die technische Grenze zwischen Analyseausführung
und zurückkehrendem Compilerergebnis ab.

Referenzimplementierungen:
- `/src/server/utility/transport/sourceGraphTransport.ts`
- `/src/server/utility/transport/sourceValueGraphTransport.ts`
- `/src/server/utility/transport/astGraphTransport.ts`
- `/src/server/utility/transport/semanticGraphTransport.ts`
- `/src/server/utility/transport/analysisResultTransport.ts`
- `/src/server/utility/transport/tools/generateAstGraphTransport.cjs`
- `/src/server/source/fileSource.ts`
- `/src/server/source/expandedSource.ts`
- `/src/server/source/macroSource.ts`
- `/src/server/core/sourceValue.ts`
- `/src/server/validation/analysis.ts`
- `/src/server/validation/analysisResult.ts`

---

## Include-Abhängigkeiten und Gültigkeit der Analyse

Die aktive Include-Menge wird vom Präprozessor **für den jeweiligen
Analyselauf** gesammelt. Nur tatsächlich ausgeführte `#include`-Anweisungen
zählen; Includes aus inaktiven `#ifdef`-Zweigen nicht. Nach Abschluss der
Analyse ersetzt `DocumentRegistry` die Abhängigkeiten dieser
Übersetzungseinheit einschließlich ihrer Rückwärtszuordnung. Werden
Includes entfernt, dürfen keine alten Beziehungen bestehen bleiben.

Bei der Änderung einer Quelldatei werden die Analysen aller bekannten
einbindenden Übersetzungseinheiten invalidiert und neu angefordert. Das
gilt auch für indirekte Includes und ungespeicherte Änderungen in geöffneten
PEARL-Dokumenten. Eine Includedatei wird dafür **nicht** als vollständiges
Hauptmodul geparst.

Analyseergebnisse werden anhand der Hauptdokumentversion und der erfassten
Quellversionen auf Gültigkeit geprüft. Änderungen an offenen Dokumenten
sowie Dateisystem- und Konfigurationsereignisse führen zur Invalidierung.
Eine monoton fortgeschriebene Anforderungskennung verhindert, dass ein
überholter asynchroner Analyselauf sein Ergebnis nachträglich veröffentlicht.
Die Gültigkeitsprüfung darf nicht durch bloßes Umschalten zwischen Tabs
ersetzt werden.

Die Registry behält `addInclude()` für ältere, synthetische Tests bei.
Solche Include-Beziehungen können ohne zugängliches physisches Dokument
existieren; fehlt ihre Quellversion, ist dies nicht automatisch ein
Versionskonflikt. **Bekannte**, abweichende Versionen sind dagegen
zurückzuweisen.

Referenzimplementierungen:
- `/src/server/preproc/preprocessorContext.ts`
- `/src/server/preproc/preprocessor.ts`
- `/src/server/utility/documentRegistry.ts`
- `/src/server/server.ts`

---

## Open File und Open Folder

„Open File“ behält die bisherige Analyse einer einzeln geöffneten PEARL-Datei
bei. Im Modus „Open Folder“ werden `.P`-Dateien im geöffneten Ordner bis
zur konfigurierten Suchtiefe automatisch als Hauptdateien erkannt und
analysiert, auch wenn sie nicht als Editor-Tab geöffnet sind. Ihre Analysen
bleiben nach dem Schließen des Tabs erhalten, solange sie in der automatisch
entdeckten Menge enthalten sind.

Eine im Ordner geöffnete `.h`-Includedatei wird nicht allein deshalb zu
einer eigenständigen Übersetzungseinheit. Ihre Sprachinformationen stammen
aus einer einbindenden Hauptdatei. Hinzukommende oder entfernte `.P`-Dateien
werden über die Ordneraktualisierung berücksichtigt; Änderungen bekannter
Quellen über Editor- oder Dateisystemereignisse.

Die Ordnererkennung wird in 0.3.4 durch die ressourcenbezogene Einstellung
`pearl.translationUnits.discoveryDepth` begrenzt. `0` (Standard) sucht nur
im Workspace-Ordner wie bisher; `1` schließt dessen direkte Unterordner ein,
`2` zusätzlich die nächste Ebene usw. Je Workspace-Ordner kann ein anderer
Wert gewählt werden. Verzeichnissymbollinks werden nicht verfolgt. Die
Suchtiefe betrifft **nur automatische `.P`-Root-Entdeckung**: Explizit
geöffnete `.P`-Dateien bleiben unabhängig von der Tiefe analysierbar;
`#include`-Auflösung und verschachtelte Include-Dateien werden nicht begrenzt.

`WorkspaceManager` stellt die Folder bereit, `SettingsManager` ermittelt
asynchron die jeweils gültige ressourcenbezogene Einstellung, und nur der
`FolderTranslationUnitIndex` durchsucht den Dateibaum. Die Ordnerzugehörigkeit
wird bereits vor der asynchronen Settings-Abfrage registriert, damit eine in
der Zwischenzeit geöffnete Includedatei nicht zum eigenen Root wird. Veraltete
Settings-Antworten nach Folder- oder Konfigurationsänderungen dürfen einen
neueren Discovery-Abgleich nicht überschreiben. Neue und entfernte Roots
werden weiterhin ausschließlich über `server.ts` mit `DocumentRegistry`
und `AnalysisScheduler` synchronisiert. Geöffnete `.P`-Dateien bleiben beim
Verkleinern der Suchtiefe als explizite Analyseeinheiten erhalten.

Die entfernte Alt-Einstellung `pearl.workingDirMode` hatte keinen aktiven
Einfluss mehr auf die Analyse und wird nicht durch eine Compileroption
ersetzt. `pearl.translationUnits.discoveryDepth` ist eine LSP-/Workspace-
Einstellung, kein Feld der Compiler-`PearlSettings`. Eine umfassende
Projektkonfiguration mit ausdrücklich benannten Quellverzeichnissen ist
weiterhin keine implementierte Architekturentscheidung.

Für korrektes LSP-Feedback muss VS Code eine bearbeitete Includedatei im
Sprachmodus **PEARL** öffnen. Der VS-Code-Client weist diesen Modus beim
direkten Öffnen **bekannter, tatsächlich erfolgreich eingebundener Dateien**
automatisch zu – auch außerhalb des Workspace und bei beliebigen Endungen.
Diese Kenntnis stammt aus abgeschlossenen Übersetzungseinheitsanalysen, nicht
aus Dateiendungen oder einem zusätzlichen Verzeichnisscan. Der Client holt die
zugehörigen URIs zusammen mit den Include-Watch-Zielen ab und übernimmt sie
auch bei späteren Aktualisierungen des Include-Graphen. Bereits geöffnete
Dateien werden beim Erhalt eines neuen Snapshots ebenfalls berücksichtigt.

**Versuchte, fehlgeschlagene Includes** bleiben reine Watch-Abhängigkeiten und
berechtigen nicht zur PEARL-Sprachzuordnung. Die Sprachzuordnung setzt auch
keinen semantischen Include-Kontext: Bei mehreren Einbindungskontexten muss
die bestehende CodeLens-Auswahl verwendet werden. Die `.h`-Endung wird
weiterhin nicht global PEARL zugeordnet. Testordner können zusätzlich lokale
`.vscode/settings.json` mit `files.associations` bereitstellen.

VS Code löst bei `setTextDocumentLanguage` einen Dokument-Schließen- und
anschließend einen Dokument-Öffnen-Vorgang aus. Der Server verwendet dabei
seine bekannten Include-Abhängigkeiten, statt eine solche Datei als eigene
Übersetzungseinheit zu analysieren. Dateien ohne bekannte Einbindung werden
nicht automatisch umklassifiziert.

**Datei-URI-Identität unter Windows:** Der Client liefert für Windows-Dateien
über `vscode.Uri.toString()` eine URI wie `file:///c%3A/Projekt/Typen.H`.
`node:url.pathToFileURL()` erzeugt für denselben Pfad dagegen gewöhnlich
`file:///C:/Projekt/Typen.H`. Beide URIs sind gültig, aber als rohe
Zeichenketten verschieden. Da `DocumentRegistry`, Include-Provenienz,
Diagnosen, CodeLens und Include-Watcher bisher URI-Strings als Schlüssel
verwenden, muss die Darstellung beim Erzeugen von Dateiquellen-URIs
vereinheitlicht werden. Die Projektion erfolgt ausschließlich an der zentralen
Grenze `utility/uriUtils.uriFromFilePath()`; der Windows-Laufwerksbuchstabe
wird kleingeschrieben und sein Doppelpunkt als `%3A` kodiert. Pfadkomponenten
werden weder pauschal kleingeschrieben noch auf den Workspace begrenzt.
Relative Includes (`../...`), absolute externe Pfade, UNC und POSIX behalten
ihre bisherigen Auflösungsregeln. Für neue LSP-Clients mit anderer
URI-Serialisierung kann später eine unabhängige URI-Identitätsabbildung
nötig werden.

Referenzimplementierungen:
- `/src/server/utility/folderTranslationUnitIndex.ts`
- `/src/server/utility/workspace.ts`
- `/src/server/server.ts`

---


## Dateisystemüberwachung bekannter Include-Abhängigkeiten (Dev_0_3 / 0.3.1)

Der Präprozessor ermittelt die **tatsächlich ausgeführten** `#include`-
Anweisungen im Kontext einer vollständigen Übersetzungseinheit. Ihre
physischen Zielpfade sind unabhängig von der Dateiendung und von der Lage
relativ zum geöffneten Workspace. Verschachtelte Includes werden rekursiv
beim jeweiligen Analyselauf berücksichtigt. Es gibt **keinen** zusätzlichen
Bibliotheksscan, keine automatische Aufnahme externer Header als
Übersetzungseinheiten und keine eigene semantische Analyse pro Header.

Für die Dateisystemüberwachung werden auch fehlgeschlagene Include-Auflösungen
als **versuchte Zielpfade** erfasst (`PreprocessorContext.watchedIncludeUris`).
Nur so kann das spätere Wiederanlegen einer zuvor gelöschten Includedatei
einen neuen Analyselauf auslösen. Die erfolgreich eingebundenen Dateien
(`includedSourceUris`, `includeOccurrences`) bleiben davon getrennt:
Ein nicht existierendes Ziel darf keine semantische Include-Kontextoption
oder erfundene Deklaration erzeugen.

`DocumentRegistry` übernimmt diese Watch-Abhängigkeiten erst mit einem
akzeptierten `AnalysisResult`; überholte Analysen dürfen weder den
Include-Graphen noch die Watch-Menge ersetzen. Die Registry verwaltet für
jeden aktiven Übersetzungseinheits-Root die aktuellen Watch-Pfade und
zugehörige Rückwärtsbeziehungen. Werden Includes durch `#ifdef` oder
Makroänderungen entfernt, werden auch die entsprechenden Watch-Pfade beim
nächsten akzeptierten Ergebnis entfernt. Beim Schließen eines Roots fallen
seine Abhängigkeiten weg; gemeinsam verwendete Pfade bleiben erhalten,
solange noch ein anderer Root darauf verweist.

Der Language Server liefert dem VS-Code-Client die **vollständige Menge**
aktuell bekannter Watch-Ziel-URIs über `pearl/getIncludeWatchTargets` und
`pearl/includeWatchTargets`. Zusätzlich enthält derselbe Snapshot in
`includedUris` ausschließlich erfolgreich eingebundene Quelldateien aus dem
akzeptierten Include-Graphen. Änderungen dieser zweiten Menge erhöhen die
Snapshot-Revision selbst dann, wenn die Watch-Pfade identisch bleiben (z. B.
beim Wiederanlegen einer zuvor fehlenden Datei). Eine monoton steigende Revision verhindert,
dass ein verspätet eingetroffener Anfangssnapshot eine neuere Menge
überschreibt. Eine zusätzliche Server-Session-ID erlaubt die Neuinitialisierung
nach einem Language-Server-Neustart. Der Client verwendet `vscode.RelativePattern` mit explizitem
Verzeichnis und nicht rekursivem `*`-Glob; pro Verzeichnis wird ein Watcher
angelegt. Die Ereignisse werden nach den tatsächlich bekannten Ziel-URIs
gefiltert und über `workspace/didChangeWatchedFiles` zum bestehenden
Server-Ereignisweg zurückgesendet. Dadurch funktionieren die Watcher auch
**außerhalb** aller geöffneten Workspace-Folder. Eine starre Liste
unterstützter Include-Endungen ist nicht vorgesehen.

Bestehende Workspace-Watcher für `.p`/`.P` und `.h`/`.H` werden nicht
doppelt registriert; innerhalb des Workspace werden zusätzliche
Client-Watcher nur für bislang nicht abgedeckte Endungen benötigt.
Geöffnete PEARL-Dokumente melden Änderungen weiterhin über den LSP-
Dokumentlebenszyklus; Dateisystemereignisse ersetzen diesen nicht.

Referenzimplementierungen:
- `/src/server/preproc/preprocessorContext.ts`
- `/src/server/preproc/preprocessor.ts`
- `/src/server/validation/analysisResult.ts`
- `/src/server/utility/documentRegistry.ts`
- `/src/server/server.ts`
- `/src/client/includeDependencyWatcher.ts`
- `/src/client/extension.ts`
- `/src/server/utility/tests/externalIncludeWatch.test.ts`
- `/src/client/tests/includeDependencyWatcher.test.ts`

---

## Mehrere Einbindungskontexte derselben Datei

Eine physische Includedatei kann in mehreren Übersetzungseinheiten mit
**unterschiedlichen Makrodefinitionen** vorkommen. Ihre AST- und
Semantikergebnisse sind daher kontextabhängig. Es darf weder eine
willkürliche gemeinsame Semantik noch eine Vereinigung dieser Ergebnisse
geben.

`DocumentRegistry.getAnalysisResultForSource()` liefert für eine Include-URI
nur einen gültigen, eindeutigen beziehungsweise **explizit ausgewählten**
Kontext. Bei mehreren möglichen, noch nicht ausgewählten Kontexten gibt sie
kein beliebiges Analyseergebnis zurück. Solange eine ausdrücklich gewählte
Übersetzungseinheit nach einer Quelländerung erneut analysiert wird, darf die
Anfrage nicht vorübergehend auf eine andere umschalten.

Für mehrfach eingebundene Dateien stellt der LSP eine **CodeLens** bereit.
Über den Client-Befehl `pearl.pickIncludeContext` und eine native QuickPick-
Liste kann eine einbindende `.P`-Datei beziehungsweise ein einzelnes
Einbindungsvorkommen ausgewählt oder die Wahl geändert werden. Die Auswahl gilt pro
physischer Include-URI und wird von Hover, Navigation und Semantic Tokens
beachtet. Sie bleibt erhalten, solange die gewählte Einbindung gültig ist.
Bei nur einem Einbindungskontext erfolgt die Auswahl automatisch.

Die Diagnoseergebnisse werden **pro Übersetzungseinheit** getrennt
verwaltet. Ein neuer Analyselauf darf die Ergebnisse anderer Module nicht
löschen. Die CodeLens wählt einen semantischen Kontext für Hover,
Navigation und kontextbezogene Darstellungen; sie ist **keine Voraussetzung**
für die projektweite Diagnoseerfassung.

**Diagnoseveröffentlichung in Dev_0_3, Paket 14:** Die projektweite Übersicht
veröffentlicht bei noch nicht ausgewählten, mehrfach eingebundenen Dateien
die Compilerfehler und Warnungen **aller** beteiligten Übersetzungseinheiten,
mit Herkunftskennzeichnung und Zusammenfassung gleicher Meldungen.
Dabei werden die semantischen Analyseergebnisse nicht vermischt: Vereinigt
werden ausschließlich die fertigen, unveränderten Diagnosebeiträge zur
Problems-Ansicht. Inaktivitäts-Hinweise (`Hint` und `Unnecessary`) werden
in dieser Übersicht weggelassen; bei sonstigen Warnungen wird das
`Unnecessary`-Tag für die Übersicht entfernt, damit eine fremde Auswertung
nicht versehentlich Quellzeilen abdunkelt.

Nach der expliziten CodeLens-Auswahl stammen normale Warnungen, Hinweise
und die Abdunklung aus dem gewählten Include-Vorkommen. **Compilerfehler
aller anderen Kontexte bleiben sichtbar** und erhalten eine Herkunftsangabe.
Das gilt auch, wenn nur ein Vorkommen einen Fehler enthält und im Editor
bereits ein anderes, fehlerfreies Vorkommen ausgewählt ist. Entfernte oder
behobene Fehler verschwinden, sobald die zugehörige Übersetzungseinheit
erneut analysiert beziehungsweise entfernt wurde.

**Deduplizierung auch nach Kontextauswahl (Paket 15):** Die Menge der
Compilerfehler wird für jede physische Datei-URI stets aus **allen**
analysierten Übersetzungseinheiten und Include-Vorkommen gebildet. Der
`DiagnosticPublicationManager` fasst gleiche Fehler anhand ihrer vollständigen
LSP-Diagnosemerkmale (insbesondere Position, Meldung und Schweregrad) zu
einem Eintrag mit sämtlichen Herkunftsangaben zusammen. Die ausgewählte
Einbindung wird dabei **nicht zusätzlich** als unveränderter Fehlerbeitrag
angehängt. Nur Warnungen, Informationen und Hinweise stammen nach einer
CodeLens-Auswahl aus dem gewählten Vorkommen. Verschiedene Fehler an
derselben Quellposition bleiben voneinander unterscheidbar. Dies ist eine
reine Darstellungsregel; die einzelnen Compileranalysen bleiben getrennt.

**Lesbare Problems-Ansicht (0.3.x):** Bei gemeinsam eingebundenen
Quelldateien beginnt die LSP-Diagnosemeldung immer mit dem eigentlichen
Fehlertext. Die Anzahl der betroffenen Kontexte steht kompakt am Ende der
Meldung; die vollstaendigen Herkunftsbezeichnungen stehen in genau einem
`Diagnostic.relatedInformation`-Eintrag. Dieser verweist bewusst auf die
physische Fehlerstelle und behauptet keine nicht rekonstruierte
`#include`-Position. Die Herkunftsliste wird stabil sortiert. Dadurch
wachsen die Problems-Zeilen nicht mit der Zahl der Uebersetzungseinheiten;
die vorhandene Deduplizierung, kontextunabhaengige Fehleraggregation und
kontextabhaengigen Warnungen bleiben unveraendert.

**Projektweite Reduktion von Unused-Warnungen (0.3.6):** Für gewöhnliche
Deklarationen und Makrodefinitionen in mehrfach eingebundenen Quelldateien
bleiben die Compileranalysen **vollständig unabhängig**. Der Compiler liefert
weiterhin alle kontextabhängigen Unused-Warnungen und unveränderte Verwendungsdaten.
Erst der LSP-`DiagnosticPublicationManager` unterdrückt eine veröffentlichte
`semantic.unused-symbol`- bzw. `preproc.unused-macro`-Warnung, wenn eine
andere aktuell gespeicherte, erfolgreich validierte Übersetzungseinheit
**dieselbe physische Deklaration nachweislich verwendet**. Diese reduzierte
Ansicht gilt sowohl vor als auch nach der Auswahl eines Include-Kontexts;
alle anderen Warnungen und Compilerfehler folgen unverändert den oben
dokumentierten Regeln. Der unbenutzte Teil einer gemeinsamen Datei wird
weiterhin gemeldet, wenn ihn keiner der bekannten Kontexte verwendet.

Der Server reicht nur unveränderliche, aus den bereits bestehenden
`SymbolUsageIndex`- und `MacroOccurrenceIndex`-Daten abgeleitete
Deklarationsnachweise an die Diagnoseveröffentlichung weiter. Eine
Zuordnung verlangt gleiche physische Datei und Position, Symbolname und
Symbolart sowie eine übereinstimmende Typ- bzw. Makrodefinition.
Makroerzeugte Bezeichner und uneindeutige Deklarationen bleiben konservativ
**ungefiltert**. Ein neues Analyseergebnis ersetzt seine früheren Nachweise
atomar; beim Entfernen einer Übersetzungseinheit werden sie mit entfernt.
Damit erscheinen zuvor ausgeblendete Warnungen bei Bedarf wieder.
Die neue Regel behauptet **keine** Vollständigkeit über nicht entdeckte
Übersetzungseinheiten oder externe Library-Nutzer. Eine explizite
Unterdrückung von Warnungen in öffentlichen Library-APIs ist ein separates,
späteres Thema und gehört nicht zu dieser Konsolidierung.

**Technische Grenze:** LSP `textDocument/publishDiagnostics` liefert nur
eine Liste je physischer Datei-URI. Deshalb kann VS Code ohne zusätzliche
Client-Infrastruktur keine unabhängige projektweite Probleme-Ansicht **und**
eine vollständig separat gefilterte Liste von Editor-Markierungen derselben
Datei darstellen. Die angezeigten Fehler aus anderen Kontexten sind deshalb
auch im Editor sichtbar; ihre Nachricht nennt die Herkunft. Warnungen und
Hinweise anderer Kontexte werden nach einer expliziten Auswahl dagegen
nicht zusätzlich ausgegeben. Für eine dauerhaft vollständige, von der
Editorauswahl unabhängige Anzeige **aller** Meldungen wäre eine eigene
Projekt-Diagnostik-Sicht erforderlich.

Unabhängig von dieser Präsentation gilt weiterhin: Bei mehreren möglichen
Einbindungskontexten darf `DocumentRegistry` für semantische LSP-Anfragen
keinen beliebigen AST- oder Semantikkontext auswählen. Die bislang
implementierte Kontextwahl bleibt unverändert.

### Auswahl einzelner Include-Vorkommen (Paket 06)

Die CodeLens zeigt nun jedes **tatsächlich ausgeführte Include-Vorkommen**
als eigene Auswahlmöglichkeit an. Auch bei nur **einer** Übersetzungseinheit
können mehrere Einträge erscheinen. Ein Eintrag besteht aus der URI der
Übersetzungseinheit und der `IncludeOccurrence.id`; verschachtelte Includes
werden durch die vollständige Kette der einbindenden Direktiven unterschieden.

Die Registry speichert die explizite Wahl pro physischer Includedatei. Wird die
Übersetzungseinheit nach einer Headeränderung neu analysiert, wird das aktuell
gültige `expandedSpan` anhand der stabilen Kennung erneut ermittelt. Ist die
ursprüngliche Einbindung nicht mehr vorhanden, wird **kein** anderes Vorkommen
als Ersatz gewählt. Die bestehenden APIs zur Auswahl einer Übersetzungseinheit
bleiben für Analysen ohne Vorkommensmetadaten und eindeutig eingebundene Dateien
kompatibel.

Für AST-Abfragen erhält `SourceOffset` bei mehrfacher Einbindung **innerhalb
des ausgewählten Moduls** optional `occurrenceSpan` in Koordinaten
des expandierten Textes. `SourceValue.contains()` prüft in diesem Fall neben
URI/physischem Offset auch die `lexicalLocation` im gewählten Expansionsbereich.
So bleiben AST-Knoten, `SourceValue` und DocumentationProvider unverändert;
Quellwerte **ohne** geeignete lexikalische Herkunft werden nicht als
vermeintlich eindeutig ausgegeben. Find References und semantische Tokens
berücksichtigen die gleiche Herkunftsgrenze beim Identifizieren bzw.
Hervorheben. Die Signature-Help-Indexierung berücksichtigt die lexikalischen
Klammerpositionen. Makro-Hervorhebungen mit unzureichender Herkunft werden
bei wiederholten Einbindungen nicht einem beliebigen Vorkommen zugeordnet.

**Vorkommensbezogene Inaktivitätsmarkierungen (Paket 07):**
`PreprocessorConditionalBlock` trägt bei Include-Vorgängen die stabile
`includeOccurrenceId`. `PreprocessorInactiveRegionCollector.collectWithOrigins()`
behält diese Identität beim Erzeugen der Bereiche. Die aus diesen Bereichen
abgeleiteten `ProblemTag.Unnecessary`-Hinweise tragen die ID über
`Problem` und den internen `MappedDiagnostic` bis zur Diagnoseveröffentlichung.
`DiagnosticPublicationManager` filtert sie nach dem ausgewählten
Include-Vorkommen und entfernt die interne Kennung vor dem LSP-Versand.
Ohne eindeutige Auswahl werden statt einer beliebigen Ausführung die
projektweiten Fehlermeldungen und Warnungen publiziert, jedoch keine
kontextfremden Inaktivitäts-Hinweise. Bei einer expliziten Auswahl werden
vorkommensgebundene Warnungen und Hinweise gefiltert, während Fehler aus
anderen Übersetzungskontexten sichtbar bleiben. Damit
wird eine beim ersten Include aktive `#ifndef`-Region nicht wegen eines
späteren, durch den Guard unterdrückten Includes fälschlich abgedunkelt.

**Semantische Diagnosen mit nachgewiesener Herkunft (Paket 13):**
`SemanticDiagnostic` kann zusätzlich zur physischen `location` die
`lexicalLocation` des deklarierenden `SourceValue` weiterreichen. Der
`UnusedSymbolAnalyzer` erhält sie für seine Verwendungswarnungen; der
`Validator` ordnet sie anhand der `IncludeOccurrence.expandedSpan` der
konkreten Einbindung zu. In verschachtelten Includes ist die engste
passende Spanne maßgeblich; bei fehlender oder uneindeutiger Herkunft
wird keine Einbindungskennung geraten. Der Diagnose-Publisher filtert
diese Warnungen genauso wie die Inaktivitätsmarkierungen. Damit
verschwindet beispielsweise die Warnung für eine `DCL`-Variable bei der
Auswahl eines späteren, durch Include-Guard deaktivierten Vorkommens.
Der Semantic Analyzer selbst muss dazu weder CodeLens noch Workspace
kennen. Noch nicht alle übrigen semantischen, syntaktischen oder
präprozessorbezogenen Probleme tragen diese Herkunftsmetadaten.

**Vorkommensbezogener Präprozessor-Hover und Folding (Paket 08):**
`PreprocessorConditionalBlockLookup` filtert die bereits mit
`includeOccurrenceId` versehenen Bedingungsblöcke nach dem explizit
gewählten Include-Vorkommen. Dadurch zeigen `#ifdef`, `#ifndef`, `#else`
und `#endif` im Hover die Auswertung des tatsächlich ausgewählten
Präprozessorlaufs, statt eine Auswertung eines anderen Vorkommens zu
übernehmen. Der bestehende DocumentationProvider bleibt unverändert.

**Hover auf dem geprüften Makronamen (Paket 21):**
Ein bedingter Präprozessorblock speichert neben der Position des
`#ifdef`-/`#ifndef`-Direktivtokens auch die eigene physische
`macroLocation` des geprüften Bezeichners. Der `PreprocessorConditionalBlockLookup`
ordnet beide Positionen demselben Bedingungsblock zu und liefert denselben
`PreprocessorConditionalBlockDocumentationProvider`. Leerraum zwischen den
Tokens und andere Makrovorkommen gehören nicht zum Bedingungs-Hoverbereich.
Die Herkunft nach `IncludeOccurrence.id` wird vor der Positionsprüfung
gefiltert. Das funktioniert auch bei Makronamen ohne aktuelle Definition;
die zuvor ausgewertete Bedingung bleibt maßgeblich. Für diese LSP-Funktion
wird weder erneut präprozessiert noch ein alternativer Makroindex aufgebaut.

Folding verwendet die **physische URI des angefragten Dokuments**.
Die syntaktischen externen und internen Bedingungsregionen und Blockkommentare werden
für jedes Editor-Dokument unabhängig von der Include-Ausführung lexikalisch
gesammelt; hierzu dient `PhysicalPreprocessorFoldingCollector`. Der
bisherige `PreprocessorFoldingCollector`, der evaluierte Bedingungsblöcke
verarbeitet, ist für diese kontextfreie Editorfunktion nicht erforderlich.
`IncludeOccurrence.source` hält die originale `FileSource`-Instanz des
ausgeführten Includes fest; damit kann `AstFoldingCollector` zusätzlich
Faltungsregionen aus genau diesem Vorkommen ermitteln. Für den AST findet
kein zweiter Parserlauf statt. Vor der LSP-Umsetzung werden Bereiche
anderer physischer Quelldateien ausgeschlossen und doppelte Zeilenbereiche
entfernt.

**Weiterhin offen:** Andere Präprozessorindizes (insbesondere Makro- und
Compiler-Options-Hover) sowie weitere Compilerdiagnosen besitzen nicht
durchgängig eine vorkommensbezogene Herkunft. Diese Funktionen dürfen bei
wiederholten Includes keine beliebige Auswertung präsentieren. Weitere
Diagnosen dürfen nicht ohne ausreichenden Herkunftsnachweis einem
beliebigen Include-Vorkommen zugeordnet werden.

### Identität einzelner Include-Vorkommen (Infrastruktur ab Dev_0_3, Paket 05)

Der Präprozessor erfasst zusätzlich zur deduplizierten Abhängigkeitsmenge
`includedSourceUris` nun die **einzelnen tatsächlich ausgeführten**
`#include`-Vorkommen in `PreprocessorContext.includeOccurrences`. Jedes
`IncludeOccurrence` enthält eine Kette physischer `#include`-Stellen
(URI der einbindenden Datei, Offset der Direktive und URI der eingebundenen
Datei) sowie den Bereich dieses Vorkommens im gemeinsamen expandierten Text.
Damit sind zwei Einbindungen derselben Datei innerhalb einer Übersetzungseinheit
und auch mehrfach erreichte verschachtelte Includes unterscheidbar.

Die aus der Kette gebildete Identität ist unabhängig von der Länge des
Expansionstextes. Ein normaler Textwechsel innerhalb der eingebundenen Datei
ändert ihre Identität daher nicht; wird eine einbindende Direktive verschoben
oder die Einbindungskette verändert, kann eine spätere Auswahl ungültig werden.
Die Bereiche im Expansionstext dürfen dagegen nach jeder Analyse neu sein.

`Validator.analyze()` übergibt diese Vorkommen als Metadaten in
`AnalysisResult.includeOccurrences`. Es wird weiterhin **genau ein**
expandierter Text, Parserlauf, AST und semantischer Kontext pro
Übersetzungseinheit erzeugt. `SourceValue.lexicalLocation` enthält bereits
die Position im expandierten Text, während `location` auf die physische
Quelle verweist; diese Unterscheidung bildet die Grundlage für eine spätere
vorkommensbezogene Positionssuche.

Die Ergänzung der vorkommensbezogenen CodeLens und AST-Lookup-Grenze ist
in Paket 06 umgesetzt; verbleibende Besonderheiten der Präprozessorindizes
und Diagnoseveröffentlichung sind oben ausdrücklich als offen dokumentiert.

Referenzimplementierungen:
- `/src/server/preproc/includeOccurrence.ts`
- `/src/server/preproc/preprocessor.ts`
- `/src/server/preproc/preprocessorContext.ts`
- `/src/server/source/expandedSource.ts`
- `/src/server/validation/analysisResult.ts`
- `/src/server/preproc/tests/includeOccurrences.test.ts`
- `/src/server/utility/tests/includeOccurrenceSelection.test.ts`
- `/src/server/core/sourceValue.ts`
- `/src/server/semanticTokens/sourceHighlightMapper.ts`

Referenzimplementierungen:
- `/src/server/utility/documentRegistry.ts`
- `/src/server/lsp/diagnosticPublicationManager.ts`
- `/src/server/server.ts`
- `/src/server/utility/tests/includeContextSelection.test.ts`

### Navigationsbezogene Include-Kontextübernahme (Dev_0_3, Paket 16)

Die bestehende CodeLens-Auswahl ist ein **expliziter** Nutzerzustand pro
physischer Includedatei. Eine reine `textDocument/definition`-Abfrage darf
diesen Zustand nicht verändern, weil VS Code denselben Request auch für
Peek Definition verwendet.

Der Compiler ermittelt die Definition einschließlich ihrer
`SourceValue.lexicalLocation`. Der Server kann daraus über
`IncludeOccurrence` die vollständige Einbindungskette und ihre stabile ID
bestimmen. Die read-only Anfrage `pearl/resolveDefinitionContext` liefert
nur dann ein Ergebnis, wenn der tatsächliche Definitionsort und die
konkrete Einbindung eindeutig übereinstimmen. Der Client merkt sich dieses
Ergebnis kurzzeitig und aktiviert es über `pearl/activateNavigationContext`
erst nach einem zum Definitionsziel passenden Wechsel in den aktiven Editor.
Die Aktivierung verwendet dieselbe Registry- und Refresh-Funktion wie die
manuelle CodeLens-Auswahl; der Compiler bleibt davon unabhängig.

Der Herkunftsnachweis folgt **der tatsächlichen Include-Kette**, unabhängig
von Dateiendungen oder Workspace-Grenzen. Beim Navigieren in eine bekannte
externe Includedatei kann der Client gezielt deren Dokument-Sprachmodus auf
PEARL setzen. Er ordnet aber **nicht** pauschal alle Dateien mit einer
bestimmten Endung zu. Die Behandlung von direktem Öffnen unbekannter
Dateien sowie die Überwachung externer Dateien ohne geöffneten Editor
sind davon getrennte Aufgaben und mit Paket 16 nicht gelöst.

### Native Peek Definition: bewusst akzeptierte Einschränkung (Dev_0_3 / 0.3.1)

Die native Peek-Ansicht von VS Code verwendet für die Definition dieselbe
physische Datei und dieselbe URI wie ein regulärer Editor. Eine
`textDocument/definition`-Anfrage unterscheidet nicht zuverlässig zwischen
*Go to Definition* und *Peek Definition*. Auch anschließende semantische
LSP-Anfragen (beispielsweise Hover und Referenzen) übermitteln keine
Identität der jeweiligen Peek-Ansicht oder die Herkunft des aufrufenden
Include-Vorkommens.

Unsere Include-Kontextauswahl ist dagegen bewusst an die physische Datei
und das konkrete `IncludeOccurrence` gebunden. Sie kann deshalb für ein
Peek-Fenster keinen eigenständigen, gleichzeitig zu einem normalen Editor
abweichenden Kontext garantieren. Daraus folgt die verbindliche Regel:
**Eine Definitionsabfrage allein darf den gespeicherten Include-Kontext
nicht verändern.** Erst die tatsächliche Navigation in einen regulären
Ziel-Editor darf den ermittelten Herkunftskontext automatisch aktivieren.

Bei einer direkt geöffneten, mehrfach eingebundenen Datei ohne gewählten
Kontext bleiben semantische Funktionen in Peek gegebenenfalls eingeschränkt.
Das ist kein Fehler in der Compileranalyse und wird nicht durch die Wahl
eines beliebigen Parent-Moduls kaschiert. Der vorgesehene Weg ist, die
Includedatei regulär zu öffnen und über die CodeLens den passenden
Einbindungskontext auszuwählen. Anschließend können auch die semantischen
Informationen der Peek-Ansicht diesen Kontext verwenden. Ein direkter
*Go to Definition*-Sprung übernimmt den bekannten Herkunftskontext wie
oben beschrieben.

Für Dev_0_3 / 0.3.1 wird **bewusst keine Peek-Sonderlösung** eingeführt:
kein temporäres Umschalten des global gespeicherten Kontexts bei einer
Definitionsanfrage, keine künstlichen virtuellen Kopien physischer Dateien
und keine eigene Peek-Oberfläche. Diese Ansätze würden zusätzliche Zustände,
Source-Mapping und Aktualisierungslogik erfordern beziehungsweise andere
Editoransichten beeinflussen. Der Aufwand und das Stabilitätsrisiko stehen
zurzeit in keinem angemessenen Verhältnis zum Nutzen. Die Entscheidung kann
neu bewertet werden, falls VS Code/LSP künftig eine belastbare,
ansichtsspezifische Kontextübergabe ermöglicht.

---

# Folding

Folding-Regionen werden von dem AST-Knoten erzeugt, der die vollständige syntaktische Struktur kennt – nicht notwendigerweise von dem Knoten, der den gefalteten Bereich selbst repräsentiert.

# Syntaxhervorhebung und RTOS-UH-Hexzahlen (Dev_0_3 / 0.3.2)

Die TextMate-Grammatik (`syntaxes/pearl.tmLanguage.json`) dient ausschließlich
der lexikalischen Darstellung im Editor. Sie ist weder Bestandteil der
Compileranalyse noch die normative Quelle für die PEARL-Syntax.

Fuer RTOS-UH-Hexzahlen ohne `$`-Präfix werden nur eng umrissene
syntaktische Kontexte hervorgehoben: das Hexargument von `EV(...)`, das
erste Argument von `BU(...)`, sowie die Kopfoptionen `S`/`SC`, `CODE`
und `VAR`. Der nachgestellte Zugriffscode bei `BU(hexadresse,code)`
bleibt dezimal. Die Werte von `MB=$...` und `AI=$...` erfasst bereits die
allgemeine Regel für `$`-Hexzahlen. Die Sonderform `/*+R=hexwert ... */`
(bzw. `/*-R... */`) wird innerhalb eines Compilerkommentars gesondert
erkannt. BIT-Literale mit `B4` bleiben eigene Token.

Alle diese Werte erhalten `constant.numeric.hex.pearl`. Eine pauschale
Klassifizierung aller Ziffernfolgen mit Zeichen `A` bis `F` wäre falsch,
da die Bedeutung vom syntaktischen Kontext abhängt. Lexer und Parser
werden für Editorfarben nicht modifiziert. Die TextMate-Grammatik
validiert keine Ausdruecke; verbindliche Diagnosen entstehen ausschließlich
aus der Compileranalyse.

## RTOS-UH: Längen von Hexwerten in SYSTEM-Deklarationen (0.3.2)

Bei `EV(hexnum8)` gelten **1 bis 8** Hexziffern (RTOS-UH,
Abschnitt 6.12; das zugrundeliegende Ereignismuster hat 32 Bit).
Die Schreibweise muss weder links mit Nullen aufgefüllt werden noch exakt
achtstellig sein. Die Prüfung verbleibt bei `InterruptSystemObjectParser`
und verwendet die generische Bereichsprüfung im `ParserBase`.

Bei alphanumerischen SYSTEM-DATIONs verwendet RTOS-UH (Abschnitt 5.5.1)
`MB=$xx` mit **exakt 2** Hexziffern und `AI=$xx` bzw.
`AI=$xxxx` mit **exakt 2 oder 4** Hexziffern. Drei Ziffern sind
insbesondere **nicht** zulässig. `AlphicDationSystemObjectParser`
benutzt dazu die gemeinsame Prüfung für explizit erlaubte Längen;
das `$`-Präfix zählt nicht mit. Die `SourceValue`-Repräsentation
bewahrt die ursprüngliche Schreibweise; es findet keine implizite
Nullauffüllung oder neue Typsemantik statt. Die TextMate-Regeln
sind von diesen Compilerprüfungen unabhängig.

---

## RTOS-UH: 32-Bit-Hexwerte bei Moduloptionen und R-Steuerkommentaren (0.3.2)

Die Modul-Kopfeinstellungen `S=`, `SC=`, `CODE=` und `VAR=` tragen
Modulgroessen bzw. Startadressen im 32-Bit-Format. Sie akzeptieren mit
oder ohne `$`-Praefix **1 bis 8 Hexziffern**. Die achtstellige Grenze
wird in `resolveModuleControls()` waehrend der semantischen Auswertung
geprueft, nicht in der generischen Lexer- oder Parserprimitive.
Dabei zaehlt das `$`-Praefix nicht mit; auch neun Stellen mit fuehrender
Null sind unzulaessig. Bei Ueberschreitung entsteht
`InvalidCompilerSettingValue`. Der AST bewahrt die Quellschreibweise;
es findet weder Rundung noch Abschneiden auf 32 Bit statt.

Der RTOS-UH-Steuerkommentar `/*+R...*/` bzw. `/*-R...*/` (Handbuch
Abschnitt 5.4.8) ist explizit auf **maximal 8 Hexziffern** beschraenkt.
Gleichheitszeichen und `$` sind optional (z.B. `/*+R=$5000 Text */`,
`/*+R5000 Text */`). Compilersteuerkommentare bleiben lexikalische
Information und werden nicht in den PEARL-AST ueberfuehrt.
`CompilerControlAnalyzer` prueft bei erkennbaren R-Hexangaben deren
Laenge. Er meldet eine zu lange Angabe als **LSP-Warnung**, nicht als
Parser- oder Compilerfehler: RTOS-UH dokumentiert, dass fehlerhafte
Steuerkommentare ohne Compilerwarnung wirkungslos bleiben koennen.
Die Implementierung interpretiert die Speicherreservierung selbst nicht
und aendert keine Kompilieroptionen.

---

## Worker-Ausführung der Compilerpipeline (erste Integration)

Nach erfolgreich getesteter Snapshot-Erfassung und vollständigem
`AnalysisResult`-Roundtrip steht ein erster `WorkerAnalysisExecutor` bereit.
Die Ausführung ist **explizit zuschaltbar**, nicht globaler Default:
`PEARL_ANALYSIS_EXECUTOR=worker`. Ohne diese Umgebungsvariable verwendet
`server.ts` weiterhin `LocalAnalysisExecutor`. Die zweite F5-Konfiguration
`Run PEARL Extension (Worker)` startet gezielt den Worker-Modus.

**Zuständigkeiten und Grenzen:**

- `AnalysisScheduler` verwaltet weiterhin Auftragsreihenfolge, Prioritäten und
  Debouncing; `DocumentRegistry` vergibt Request-IDs, besitzt die Ergebnisse
  und entscheidet allein über deren Gültigkeit. Inklusive der Prüfung aller
  Quellversionen **nach** der asynchronen Analyse bleibt die Orchestrierung in
  `server.ts`. Ein Worker publiziert keine Diagnostics und verändert keine
  LSP-Provider oder Registry-Objekte.
- Der `AnalysisSnapshotCollector` zeichnet die tatsächlich ausgeführten
  Includes auf. Erst der **abgeschlossene** `AnalysisExecutionInput` mit
  `includeSnapshots` darf an den Worker gesendet werden; fehlende Daten
  erzeugen einen Fehler. Der Worker besitzt weder `DocumentRegistry` noch
  `WorkspaceManager` und benötigt keinen Dateisystemzugriff. Die für ihn
  verwendete `Validator(logger)`-Konstruktionsform verlangt einen expliziten
  `IncludeSourceResolver` beim Analyseaufruf; die bisherige
  `Validator(workspaceManager, registry, logger)`-Form bleibt vorerst kompatibel.
- `analysisWorkerProtocol.ts` definiert Daten-Nachrichten mit Request-ID.
  Der Worker führt den Validator mit `SnapshotIncludeSourceResolver` aus,
  kodiert das Ergebnis mit `encodeAnalysisResult` und sendet ausschließlich
  `AnalysisResultWire` zurück. `WorkerAnalysisExecutor` rekonstruiert vor
  dem Auflösen des Promise mit `decodeAnalysisResult` die echten Compilerobjekte.
- Der erste Executor hält **einen dauerhaften Worker** und sendet höchstens
  einen Auftrag gleichzeitig. Intern wartet eine FIFO-Liste. Bei Fehlern
  werden die betroffenen Promises abgelehnt, bei Worker-Ausfall alle offenen
  Promises. **Keine stille lokale Ersatzanalyse**, da diese den LSP-Hauptthread
  wieder blockieren würde. Shutdown beendet den Thread und lehnt offene
  Aufträge ab. Ein automatischer Neustart oder ein Worker-Pool gehört noch
  nicht zu dieser Version.
- Das esbuild-Projekt baut `analysisWorker.ts` als **zweites Server-Bundle**
  `dist/server/analysisWorker.js`; `server.ts` übergibt dessen expliziten
  Pfad an den Executor. Das ist für VS-Code-Extension-Hosts erforderlich:
  ein direktes Starten nicht gebündelter TypeScript-Quelldateien ist kein
  verlässlicher Produktionspfad.
- `analysis.worker` protokolliert Validator-, Kodierungs- und
  **Hauptthread-Dekodierungszeit** sowie die Gesamtdauer. Die Dekodierung
  bleibt vorläufig synchron im LSP-Hauptthread; die Event-Loop kann dadurch
  bei großen Übersetzungseinheiten weiterhin verzögert werden. Die
  Snapshot-Erfassung läuft ebenfalls noch im Hauptthread. Der Scheduler
  startet vorerst auch im Worker-Modus keine zweite TU, bevor die erste
  abgeschlossen ist: Dies ist **Isolation, noch keine TU-Parallelisierung**.
- Der Worker erhält standardmäßig keine Debugger-`execArgv` des Elternthreads,
  damit parallele Debug-Ports nicht kollidieren. Debugging des Workers benötigt
  später eine gesonderte Konfiguration.

**Absicherung:**

- Unit-Tests prüfen FIFO-Reihenfolge, Quellversionen, geschlossene Snapshots,
  Worker-Fehler, ungültige IDs, Exit, PostMessage-Fehler und Dispose.
- Ein Integrationstest startet einen **echten Worker-Thread** mit der
  tatsächlichen Validatorpipeline und vergleicht sein rekonstruiertes
  `AnalysisResult` mit einem lokalen Ergebnis. Der Test-Bootstrap lädt die
  TypeScript-Quelldatei nur für `node:test`; produktiv gilt ausschließlich
  der esbuild-Einstiegspunkt.
- Die bisherigen Provider-Paritätstests bleiben maßgeblich. Eine
  Aktivierung als Default ist von gesonderten F5-Integrationstests und
  Last-/Speichermessungen abhängig; die später eingeführten Pool-Varianten
  sind unten dokumentiert und bleiben ausdrücklich zuschaltbar.

Referenzimplementierungen:
- `/build.mjs`
- `/.vscode/launch.json`
- `/src/server/analysisWorker.ts`
- `/src/server/utility/analysisWorkerProtocol.ts`
- `/src/server/utility/workerAnalysisExecutor.ts`
- `/src/server/utility/analysisExecutor.ts`
- `/src/server/utility/transport/analysisResultTransport.ts`
- `/src/server/validation/validator.ts`
- `/src/server/utility/tests/workerAnalysisExecutor.test.ts`
- `/src/server/utility/tests/workerAnalysisIntegration.test.ts`

---

## Messinstrumentierung und CodeLens-Refresh bei Worker-Analysen

Diese Messinstrumentierung wurde nach der ersten F5-Messung mit einem
Worker (15 Uebersetzungseinheiten) eingefuehrt. Sie gilt inzwischen fuer
**jeden** Worker des Pools. Die Ein-Worker-Variante bleibt fuer
reproduzierbare Vergleichsmessungen ausdruecklich zuschaltbar; die
Parallelisierung ist in den nachfolgenden Abschnitten beschrieben.

**Zeitmessung am Thread-Uebergang:**

- `analysis.worker` protokolliert `queueMs` (Wartezeit im Executor),
  `requestPostMs` (synchroner `Worker.postMessage`-Aufruf im LSP),
  `requestTransferMs` (Rueckkehr aus `postMessage` bis Worker-Empfang),
  `workerSetupMs` (Dokument/Resolver/Validator aufbauen),
  `analyzeMs` (Validator), `encodeMs` (Ergebnis kodieren),
  `resultTransferMs` (Beginn des Antwort-`postMessage` bis Empfang im LSP),
  `decodeMs` (Klassen und Indizes wiederherstellen), `otherMs` (verbleibende
  Messdifferenz) sowie `totalMs` (gesamter Auftrag).
- Anfang und Ende der Uebertragungsstrecken werden ueber
  `performance.timeOrigin + performance.now()` in beiden Node-Worker-Threads
  auf derselben Zeitachse gemessen. Die Zeitpunkte liegen im versionierten,
  nur aus Daten bestehenden Worker-Protokoll. Die Tests pruefen auch einen
  echten Worker-Roundtrip mit nahezu geschlossener Zeitbilanz.
- `requestTransferMs` schliesst beim **ersten** Auftrag die Worker-Anlaufzeit
  ein. `resultTransferMs` schliesst **sowohl** Structured-Clone/MessagePort
  **als auch** Wartezeiten des LSP-Eventloops ein. Eine Unterscheidung von
  Klonzeit und Scheduling innerhalb dieser Strecke ist daraus allein noch
  nicht moeglich. Die Zahlen sind Messungen, keine Ursachenzuschreibung.
- `analysis.commit` verwendet weiterhin die bestehenden
  `validatorSyncMs`/`validatorAwaitMs`; `analysis.worker` ist die detaillierte
  Aufschluesselung. Der Transport veraendert die Gueltigkeits- und
  Versionspruefungen des `DocumentRegistry` nicht.

**CodeLens-Refresh bei Analyse-Batches:**

- `AnalysisScheduler` meldet ueber einen allgemeinen Activity-Callback den
  Uebergang von *idle* nach *busy* und zurueck. *Busy* schliesst sowohl
  wartende als auch gerade laufende Analyseauftraege ein; ein Batch endet
  erst, wenn beides leer ist. Der Scheduler selbst kennt keine CodeLens.
- `CodeLensRefreshController.scheduleAnalysis()` fasst
  analysebedingte Aktualisierungen (Commits und Versionenuebernahme beim
  Oeffnen von Includedateien) bis zum Scheduler-Leerlauf zusammen. Ein
  bereits vorgemerkter, noch nicht gesendeter Analyse-Refresh kann in den
  naechsten Batch uebernommen werden.
- `CodeLensRefreshController.schedule()` bleibt fuer explizite
  Benutzeraktionen wie die Auswahl eines Include-Kontexts sofort wirksam.
  Ein laufender Analyse-Batch darf diese Anzeige nicht blockieren.
  Vorhandenes In-Flight-Handling verhindert weiterhin ueberlappende globale
  Refresh-Anfragen. Andere LSP-Funktionen, die Publikation einzelner
  Diagnostics und die CodeLens-Kontextauswahl werden nicht verzoegert.
- Der Batch-Refresh kann die erste automatische CodeLens-Aktualisierung bis
  zum Ende eines groesseren Analyse-Batches verschieben. Das entspricht dem
  gewaehlten Ziel, redundante globale Refresh-Anfragen zu vermeiden; es ist
  kein allgemeines Drosseln aller LSP-Funktionen.

Referenzimplementierungen:
- `/src/server/utility/analysisScheduler.ts`
- `/src/server/lsp/codeLensRefreshController.ts`
- `/src/server/server.ts`
- `/src/server/utility/analysisWorkerProtocol.ts`
- `/src/server/analysisWorker.ts`
- `/src/server/utility/workerAnalysisExecutor.ts`
- `/src/server/utility/tests/analysisScheduler.test.ts`
- `/src/server/lsp/tests/codeLensRefreshController.test.ts`
- `/src/server/utility/tests/workerAnalysisExecutor.test.ts`
- `/src/server/utility/tests/workerAnalysisIntegration.test.ts`

---

## Kontrollierte Parallelisierung kompletter Uebersetzungseinheiten (2 Worker)

Nach der Ein-Worker-Messung und der Aufschluesselung der Ruecktransportzeiten
kann der Worker-Modus fuer einen getrennten Vergleich mit **zwei** Threads
betrieben werden. Der lokale Executor bleibt Standard; die vorhandene
Ein-Worker-F5-Konfiguration bleibt unveraendert. Die zusaetzliche Konfiguration
`Run PEARL Extension (2 Workers)` setzt `PEARL_ANALYSIS_EXECUTOR=worker` und
`PEARL_ANALYSIS_WORKERS=2`. Die Workeranzahl ist explizit (1 bis 16), kein
automatischer Default, damit Benchmark-Ergebnisse reproduzierbar bleiben.

**Verantwortlichkeiten:**

- `AnalysisScheduler` vergibt mit `maxConcurrent=2` bis zu zwei *verschiedene*
  Translation Units gleichzeitig. Priorisierung, Debounce und Ersetzen
  ausstehender Auftraege bleiben dort. Zwei Analysen derselben Root-URI duerfen
  niemals gleichzeitig laufen, auch wenn waehrend eines laufenden Workers
  neue Bearbeitungsereignisse eintreffen. Der lokale Modus bleibt bei
  `maxConcurrent=1`.
- `WorkerPoolAnalysisExecutor` besitzt ausschliesslich mehrere isolierte
  `WorkerAnalysisExecutor`-Instanzen und deren Ressourcennutzung. Seine eigene
  FIFO-Warteschlange ist nur Backpressure und trifft keine fachlichen
  Prioritaets- oder Versionsentscheidungen. Worker besitzen keine Referenzen
  auf `DocumentRegistry` oder `WorkspaceManager`.
- `DocumentRegistry` vergibt weiterhin Request-IDs und prueft allein die
  Ergebnisgueltigkeit. `server.ts` prueft nach jedem asynchronen Resultat die
  Root-Version und alle erfassten Include-Quelltexte erneut. Ein supersediertes
  Ergebnis wird verworfen und nie publiziert; Commit und LSP-Provider verbleiben
  im Hauptthread.
- Der Scheduler meldet `busy`, solange mindestens ein Auftrag laeuft oder
  wartet. Der analysebedingte CodeLens-Refresh wird erst nach dem *gesamten*
  parallelen Batch gesendet; eine ausdrueckliche Kontextwahl bleibt sofort
  wirksam.
- `analysis.executor` protokolliert `workers`, `analysis.worker` enthaelt
  `workerId` (1-basiert). Saemtliche Transportmessungen bleiben je Worker
  erhalten. Der `resultTransferMs` kann auch bei mehreren Workern Eventloop-
  Wartezeit einschliessen; Messungen sind keine Ursachenanalyse. Der
  Hauptthread rekonstruiert Ergebnisse weiterhin synchron, wodurch kurze
  Blockaden beim Decode bestehen bleiben.

Referenzimplementierungen:
- `/src/server/utility/analysisScheduler.ts`
- `/src/server/utility/workerPoolAnalysisExecutor.ts`
- `/src/server/utility/workerAnalysisExecutor.ts`
- `/src/server/server.ts`
- `/.vscode/launch.json`
- `/src/server/utility/tests/analysisScheduler.test.ts`
- `/src/server/utility/tests/workerPoolAnalysisExecutor.test.ts`


---

## Vergleichsmessung mit vier Workern

Nach dem erfolgreichen Vergleich von lokalem Executor, einem Worker und zwei
Workern wird **ohne Aenderung an der Ausfuehrungsarchitektur** eine vierte
F5-Konfiguration `Run PEARL Extension (4 Workers)` angeboten. Sie setzt
`PEARL_ANALYSIS_EXECUTOR=worker` und `PEARL_ANALYSIS_WORKERS=4`.
Die bestehenden Konfigurationen bleiben als Messreferenzen erhalten.

- Die in `server.ts` bereits allgemein ausgelegte Workerzahl (1 bis 16)
  bestimmt sowohl `AnalysisScheduler.maxConcurrent` als auch die Groesse des
  `WorkerPoolAnalysisExecutor`. Es gibt keine voneinander abweichenden Limits.
- Vier Worker bearbeiten maximal vier unterschiedliche Root-URIs gleichzeitig.
  Eine erneute Analyse derselben Root wird bis zum Abschluss ihres bereits
  laufenden Auftrags zurueckgestellt. Gueltigkeit und Commit verbleiben beim
  `DocumentRegistry` im Hauptthread.
- `CodeLensRefreshController` erhaelt weiterhin den Busy-Zustand des **gesamten**
  Scheduler-Batches und sendet den analysebedingten Refresh erst bei Leerlauf.
  Eine explizite Kontextwahl bleibt unabhaengig davon sofort wirksam.
- `analysis.executor` meldet `workers: 4`; `analysis.worker` unterscheidet
  `workerId` 1 bis 4 und misst Validator, Kodierung, Uebertragung und Dekodierung
  getrennt. Die vier Ausfuehrungszeiten koennen ueberlappen, und `decodeMs`
  blockiert weiterhin kurz den LSP-Hauptthread. Die Summe der Workerzeiten ist
  deshalb nicht mit der gemessenen Gesamtdauer gleichzusetzen.
- Ein groesserer Pool bedeutet mehr gleichzeitig lebende Compiler-/AST-Daten
  und zusaetzlichen Speicherbedarf. Vier Worker sind vorerst nur ein
  **expliziter Benchmark-Modus**, keine neue Standardeinstellung.

Absicherung: Tests mit vier kontrollierten Slots pruefen Kapazitaetsgrenze,
Nachruecken, veraltete Root-Anfragen und einen einmaligen Idle-Uebergang.
Ein Integrationstest prueft vier echte Worker-Threads samt unabhängigen
`AnalysisResult`-Rekonstruktionen.

Referenzimplementierungen:
- `/.vscode/launch.json`
- `/src/server/server.ts`
- `/src/server/utility/analysisScheduler.ts`
- `/src/server/utility/workerPoolAnalysisExecutor.ts`
- `/src/server/utility/tests/analysisScheduler.test.ts`
- `/src/server/utility/tests/workerPoolAnalysisExecutor.test.ts`

---

## Spaetes Oeffnen einer bereits analysierten Includedatei (Worker-Start)

Bei der parallelen Projektinitialisierung kann der Preprocessor eine Includedatei
noch aus dem `DocumentRegistry`-Plattencache (Dokumentversion 0) erfassen,
waehrend VS Code dieselbe physische Datei erst danach als offenes Editor-
Dokument meldet (typischerweise Version 1). Ein solcher Wechsel ist **keine
Quelltextaenderung**, wenn das geoeffnete Dokument bytegenau denselben Text
und dieselbe Sprache enthaelt. Eine alleinige Versionspruefung nach der
Worker-Ausfuehrung wuerde in diesem Fall ein gueltiges Ergebnis verwerfen.
Beim Vier-Worker-Lasttest fuehrte das zu redundanten Analysen mehrerer Roots.

**Verbindliche Verantwortlichkeiten und Sicherheitsgrenzen:**

- `OpenSourceSnapshotVersionBridge` im LSP-Hauptthread registriert ausschliesslich
  tatsaechliche `didOpen`-Ereignisse. Eine unmittelbar nach `didOpen`
  eintreffende identische `didChangeContent`-Benachrichtigung ist kein Edit.
  Jede spaetere neue Version bzw. Text- oder Sprachveraenderung, `didClose`
  oder Dateiwachereignis widerruft den Nachweis.
- Der `AnalysisSnapshotCollector` bleibt Besitzer der unveraenderlichen,
  abgeschlossenen Quelltext-Snapshots. Seine Standardvalidierung bleibt strikt.
  Nur bei der abschliessenden Pruefung eines Worker-Ergebnisses darf der LSP
  einen expliziten `didOpen`-Nachweis fuer eine **Includedatei** vorlegen:
  erfasste Version 0, aktuelle Editorversion gleich der gemeldeten
  `didOpen`-Version, identischer Text und identischer Sprachmodus.
- Die Root-Version ist **niemals** von dieser Ausnahme betroffen. Die
  physische URI, der vollstaendige Quelltext, der Sprachmodus, alle
  `#include`-Aufloesungen und das Vorhandensein auch zuvor fehlender
  Includes werden weiterhin geprueft. Eine echte Aenderung macht das
  Ergebnis ungueltig und fuehrt weiterhin zu Invalidation und erneuter Analyse.
- Die bereits existierende `DocumentRegistry.tryAdoptSourceDocument` bleibt
  ausschliesslich fuer **bereits akzeptierte** Analyseergebnisse zustaendig.
  Der neue Nachweis ist nur fuer **noch laufende** Analysen erforderlich;
  beide Mechanismen werden nicht in den Worker oder Compiler verschoben.
  Nach erfolgreicher Validierung erfasst `setAnalysisResult` wie bisher die
  Versionen der **aktuellen** Quellen fuer die LSP-Freshness-Pruefung.
- `analysis.snapshotOpenVersionAdopted` macht eine solche Uebernahme im
  Start-Trace sichtbar. Sie vermeidet keine noetigen Reanalysen nach echten
  Aenderungen und veraendert weder Prioritaeten noch das CodeLens-Batching.

Regressionstests decken den unveraenderten `didOpen`-Fall, echte Edits,
Rueckwechsel des Textes, fehlende und neu aufgeloeste Includes,
Sprachwechsel, Root-Versionen und vier parallel laufende echte Worker ab.

Referenzimplementierungen:
- `/src/server/utility/openSourceSnapshotVersionBridge.ts`
- `/src/server/utility/analysisSnapshotCollector.ts`
- `/src/server/utility/documentRegistry.ts` (bestehende Commit-Adoption)
- `/src/server/server.ts`
- `/src/server/utility/tests/openSourceSnapshotVersionBridge.test.ts`
- `/src/server/utility/tests/openSourceWorkerIntegration.test.ts`

---

## Generationenbezogene Zusammenfuehrung nach veralteten Include-Snapshots

Bei parallelen Analysen kann eine Includedatei waehrend eines Worker-Auftrags
mehrfach editiert werden. Eine Editor-/Dateiwacheraenderung invalidiert bereits
**sofort** die zu diesem Zeitpunkt bekannten Uebersetzungseinheiten und plant
deren neue Analysen ueber den `AnalysisScheduler` (bei Texteingabe mit
200-ms-Debounce). Die gerade analysierte Root kann jedoch noch **keine**
akzeptierte Include-Kante besitzen und wird daher vom ersten Quellereignis
nicht erfasst. Ihr spaetes Worker-Ergebnis erkennt den veralteten Snapshot.

Ein solcher Fund darf **nicht nochmals alle bekannten Include-Besitzer**
invalidieren: Damit wuerden bereits vorgemerkte neuere Requests erneut ersetzt,
deren Debounce-Fenster aufgehoben und gegebenenfalls bereits laufende neue
Analysen grundlos supersediert.

`AnalysisSnapshotRecoveryCoordinator` trennt daher zwei Faelle:

- **Explizit verarbeitete Quellveraenderung seit Snapshot-Erfassung:** Das
  Quellereignis hat die zu diesem Zeitpunkt bekannten Besitzer bereits ueber
  `DocumentRegistry.invalidateUri()` invalidiert. Hat der aktuelle Worker
  dennoch ein veraltetes Ergebnis, kann seine Root dem alten Abhaengigkeitsgraphen
  gefehlt haben. Nur **diese Root** wird neu angemeldet; vorhandene Requests
  anderer Roots werden nicht erneut invalidiert oder in ihrer Entprellung
  beeinflusst.
- **Erst bei Snapshot-Validierung entdeckte Quellveraenderung:** Die
  Quellen-Invaliderung samt aller bekannten Besitzer bleibt erforderlich.
  Der Recovery-Koordinator registriert die abgearbeitete Quellgeneration,
  damit andere noch laufende Worker dieselbe Entdeckung nicht wiederholen.

Der Koordinator fuehrt ausschliesslich eine monotone Generation der
**Quellinvalidierungsereignisse pro URI**; ein Analyseauftrag haelt den Stand
unmittelbar vor der unveraenderlichen Snapshot-Erfassung fest. Die Generation
ist kein Ersatz fuer den Snapshot: Root-Version, aktuelle Request-ID,
Quelltexte, Sprachmodus, Include-Aufloesungen und Vorhandensein fehlender
Includes werden weiterhin durch `DocumentRegistry` und
`AnalysisSnapshotCollector` validiert. Ein aelterer Request wird weiterhin
vollstaendig verworfen. Wurde eine neuere Anforderung fuer dieselbe Root
bereits erstellt, darf sein Abschluss gar keine Recovery ausloesen.

**Verantwortlichkeiten:** Der Koordinator verwaltet keine Analyseergebnisse,
keine eigene Worker-Warteschlange und keine Compilerlogik. `DocumentRegistry`
bleibt Autoritaet fuer Request-IDs und Ergebnisinvalidierung;
`AnalysisScheduler` bleibt Autoritaet fuer Prioritaeten und Debounce. Die
Quelle eines bereits verarbeiteten Ereignisses wird nicht erneut breit
invalidiert. Nur neue, noch nicht verarbeitete Quellveraenderungen duerfen
die bekannten Besitzer erneut invalidieren.

Das Trace-Ereignis `analysis.snapshotRecovery` nennt `handledSources`,
`invalidatedSources` und `queuedRoots`. Bei wiederholten Edits soll dadurch
sichtbar werden, dass spaete Worker-Abschluesse laufende neuere Requests nicht
verwerfen und die globale CodeLens-Batchgrenze erhalten bleibt.

Referenzimplementierungen:
- `/src/server/utility/analysisSnapshotRecoveryCoordinator.ts`
- `/src/server/server.ts`
- `/src/server/utility/analysisScheduler.ts`
- `/src/server/utility/documentRegistry.ts`
- `/src/server/utility/tests/analysisSnapshotRecoveryCoordinator.test.ts`


---

## Vergleichsmessung mit acht Workern

Nach den Vier-Worker-Lasttests mit offener Include-Versionsadoption und
`AnalysisSnapshotRecoveryCoordinator` wird die bereits vorhandene konfigurierbare
Parallelitaet (1 bis 16) zusaetzlich mit acht Workern gemessen. Es handelt sich
um eine **reine Benchmark-Konfiguration**, nicht um eine Aenderung des
Standard-Executors oder der Architektur.

- `Run PEARL Extension (8 Workers)` setzt
  `PEARL_ANALYSIS_EXECUTOR=worker` und `PEARL_ANALYSIS_WORKERS=8`.
  Lokal, ein, zwei und vier Worker bleiben als Referenzen verfuegbar.
- `server.ts` uebergibt denselben Wert an `AnalysisScheduler.maxConcurrent`
  und `WorkerPoolAnalysisExecutor`. Der Scheduler limitiert weiterhin
  unterschiedliche Root-URIs, haelt eine bereits laufende Root bis zu deren
  Abschluss exklusiv und priorisiert interaktive Auftraege.
- Die Gueltigkeitspruefung der Root- und Include-Snapshots, die
  versionsbezogene Open-Include-Adoption und die generationsbezogene
  `AnalysisSnapshotRecoveryCoordinator`-Zusammenfuehrung gelten unveraendert.
  Auch bei acht parallelen Analysen bleiben Commit und Publikation allein
  Aufgabe von `DocumentRegistry` beziehungsweise LSP-Hauptthread.
- Das analysebedingte CodeLens-Refresh bleibt an den gemeinsamen
  Scheduler-Leerlauf gebunden. `analysis.executor` protokolliert
  `workers: 8`, die `analysis.worker`-Ereignisse enthalten `workerId` 1 bis 8.
- Acht Threads koennen CPU, Speicherbandbreite, Hauptthread-Dekodierung und
  `resultTransferMs` staerker belasten. Deshalb werden Kaltstart und
  Include-Aenderungen mit demselben 15-Root-Testprogramm verglichen. Die
  Laufzeitmessung bis zum letzten Commit und bis zum vollstaendigen
  CodeLens-Kontext ist aussagekraeftiger als die Summe der Workerzeiten.

Die neuen Tests pruefen die Kapazitaetsgrenze, Rueckstau, den Shutdown,
Root-Exklusivitaet und das gemeinsame Idle-Signal mit acht Slots sowie
acht reale unabhaengige Node-Worker mit rekonstruierbaren Analysedaten.
Die Produktionsimplementierung von Scheduler und Worker-Pool bleibt unveraendert.

Referenzimplementierungen:
- `/.vscode/launch.json`
- `/src/server/server.ts`
- `/src/server/utility/analysisScheduler.ts`
- `/src/server/utility/workerPoolAnalysisExecutor.ts`
- `/src/server/utility/tests/analysisScheduler.test.ts`
- `/src/server/utility/tests/workerPoolAnalysisExecutor.test.ts`

---

## Analyse-Worker als regulare VS-Code-Einstellung

Der gemessene Acht-Worker-Betrieb ist nun auch in der installierten VSIX
ueber `pearl.analysis.workerCount` erreichbar. **Ein einziger Wert** waehlt
Executor und Parallelitaet: `0` (Standard) verwendet den bisherigen
`LocalAnalysisExecutor`, `1` verwendet den `WorkerAnalysisExecutor` und
`2` bis `16` den `WorkerPoolAnalysisExecutor` mit entsprechender Kapazitaet.
Der `AnalysisScheduler` erhaelt dieselbe positive Parallelitaetsgrenze
(`max(1, workerCount)`). Es gibt keinen separaten Benutzer-Schalter fuer
Worker-Modus und damit keine widerspruechlichen Einstellungskombinationen.

**Initialisierungs- und Lebenszyklusgrenze:** Der VS-Code-Client liest die
window-scoped Einstellung in einer `initializationOptions`-Funktion bei
jedem LSP-Start und uebergibt sie an `server.ts`. Der Server erzeugt
Executor und Scheduler **synchron in `onInitialize`**, noch bevor in
`onInitialized` der Folder-Scan beginnen kann. Er liest die Workerzahl
nicht aus den `PearlSettings` einzelner Dateien: Eine LSP-Serverinstanz
kann nicht gleichzeitig verschiedene Worker-Kapazitaeten pro Root haben.
Bei einer Aenderung von `pearl.analysis.workerCount` wartet der Client
im `middleware.workspace.didChangeConfiguration` zuerst auf das Weiterleiten
der Konfigurationsbenachrichtigung durch den Language Client (`next`).
Erst danach fuehrt ein serialisierter Koordinator `LanguageClient.restart()`
aus und synchronisiert die Include-Watch-Snapshots erneut. Ein paralleler
`vscode.workspace.onDidChangeConfiguration`-Restart waere fehlerhaft: Er
kann den Server beenden, waehrend der Language Client noch
`workspace/didChangeConfiguration` verschickt. Der Koordinator vergleicht
den konfigurierten Wert mit dem tatsaechlich bei der letzten Initialisierung
uebergebenen Wert; andere PEARL-Einstellungen loesen keinen Restart aus. Dadurch werden laufende
Worker nicht heimlich gegen einen neuen Pool ausgetauscht. Der bestehende
Shutdown entsorgt Scheduler und Executor; danach werden beide beim
neuen LSP-Start vollstaendig neu erzeugt. Analyseergebnisse, Request-IDs,
Snapshots und CodeLens-Publikation bleiben ausschliesslich im jeweiligen
Serverprozess gueltig.

Die bisherigen F5-Benchmark-Profile mit `PEARL_ANALYSIS_EXECUTOR=worker`
und `PEARL_ANALYSIS_WORKERS=1/2/4/8` bleiben als **bewusste Overrides**
erhalten. Ohne diesen expliziten Override gilt ausschliesslich die
regulaere Einstellung, auch bei einem installierten VSIX. Andere LSP-
Clients ohne `initializationOptions` erhalten wie bisher lokale Analyse.

Referenzimplementierungen:
- `/package.json` (`contributes.configuration`)
- `/src/client/extension.ts` (`initializationOptions`, Configuration-Middleware)
- `/src/client/analysisWorkerConfigurationCoordinator.ts` (Reihenfolge und Serialisierung)
- `/src/client/tests/analysisWorkerConfigurationCoordinator.test.ts`
- `/src/server/settings/analysisExecutionSettings.ts`
- `/src/server/server.ts` (`initializeAnalysisExecution`)
- `/src/server/settings/tests/analysisExecutionSettings.test.ts`


---

## 0.3.4: Tiefenbegrenzte Erkennung von PEARL-Übersetzungseinheiten

Die automatische Discovery benutzt eine **begrenzte iterative Dateibaumsuche**
je Workspace-Folder. Der Wert `0` bewahrt das bisherige nichtrekursive
Verhalten; zusätzliche Unterverzeichnisebenen sind explizit zu aktivieren.
Der Index dedupliziert Roots aus sich überschneidenden Workspace-Foldern und
behandelt hinzukommende, entfernte und bei Suchtiefenwechsel ausgeschlossene
`.P`-Dateien mit demselben `added`/`removed`-Abgleich.

Die von VS Code angebotene Einstellung hat `scope: resource`; sie kann in
`.vscode/settings.json` je Workspace-Folder gesetzt werden. Es werden keine
Symlink-Verzeichnisse traversiert. Alle Dateien unterhalb der Grenze können
weiterhin von der normalen Include-Auflösung verwendet werden; die
Suchtiefe begrenzt niemals die Compilerverarbeitung.

Auf `workspace/didChangeConfiguration` erfolgt neben der bisherigen
Konfigurations-Invalidierung auch ein Discovery-Neuabgleich. Dies ändert
keine Zuständigkeit von Scheduler, Registry, Executor oder Compiler.

Referenzimplementierungen:
- `/package.json` (`pearl.translationUnits.discoveryDepth`)
- `/src/server/utility/folderTranslationUnitIndex.ts`
- `/src/server/settings/translationUnitDiscoverySettings.ts`
- `/src/server/settings/settingsManager.ts`
- `/src/server/server.ts`
- `/src/server/utility/tests/folderTranslationUnitIndex.test.ts`
- `/src/server/settings/tests/translationUnitDiscoverySettings.test.ts`

---

## 0.3.5: Bedienoberfläche für Include-Kontexte

Die Auswahl eines Einbindungskontexts bleibt **ausschließlich** in der
`DocumentRegistry` gespeichert. Die bewährte Zuordnung nach physischer
Include-URI, einbindender Übersetzungseinheit und stabiler
`IncludeOccurrence.id` ist unverändert. Insbesondere gibt es keinen
zweiten Kontextzustand im VS-Code-Client und keine implizite Auswahl bei
mehreren gültigen Einbindungen.

Die CodeLens zeigt weiterhin **einen** Eintrag in Zeile 0, öffnet jetzt
aber den Client-Befehl `pearl.pickIncludeContext`. Die native VS-Code-
QuickPick-Auswahl zeigt eine filterbare Liste statt bis zu 20 Schaltflächen
in einer `window/showMessage`-Antwort. Die Beschreibung jedes Eintrags
zeigt den vollständigen Einbindungspfad; die Positionsnummer unterscheidet
auch Einträge aus derselben Übersetzungseinheit.

Für geöffnete, im Workspace analysierte Includes stellt der Client den
aktiven Kontext dauerhaft in der **Statusleiste** dar (z. B.
`PROG1.P (3/19)`). Bei mehreren Kontexten öffnet ein Klick dort dieselbe
QuickPick-Liste; bei nur einem Kontext ist die Anzeige read-only.
Solange Analysen noch ausstehen, kann eine read-only Warteanzeige erscheinen.
Normale `.P`-Dateien erhalten keinen Kontextstatus. Es erfolgt **kein
Editor-Sprung** bei einem manuellen Kontextwechsel.

Dafür existieren drei UI-bezogene LSP-Nachrichten:

- `pearl/getIncludeContextState`: liest die gültigen Optionen und die
  aktuelle Auswahl für die **Version des offenen Dokuments** aus der
  `DocumentRegistry`; der Client speichert die Auswahl nicht selbst.
- `pearl/activateIncludeContext`: erwartet URI, Dokumentversion,
  Übersetzungseinheit und `occurrenceId` (für Legacy-Einbindungen `null`).
  Der Server verwirft veraltete Versionen und nutzt die bisherige
  `activateIncludeContext`-Routine für Diagnose, Folding, CodeLens und
  Semantic Tokens.
- `pearl/includeContextsChanged`: fordert nur die Aktualisierung der
  sichtbaren Statusanzeige an; 40 ms Zusammenfassung im Client schützt vor
  überflüssigen Abfragen beim Commit vieler Übersetzungseinheiten.

Die schon vorhandene automatische Kontextübernahme bei *Go to Definition*
verwendet weiterhin `pearl/activateNavigationContext` und denselben
serverseitigen Aktivierungspfad. Die Statusanzeige zieht danach den
aktuellen Zustand erneut vom Server. Überlappende asynchrone Antworten
werden über die Request-Generation verworfen. Eine nach Editieren oder
Tabwechsel veraltete QuickPick-Auswahl wird nicht aktiviert.

Die Statusleiste ist eine **Ansicht** auf den Registry-Zustand, keine
neue Quelle semantischer Wahrheit. Compiler, Parser, AST, Semantik,
`DocumentRegistry`, `AnalysisScheduler` und Worker-Executors werden
hierdurch nicht verändert. Die bisherigen Einschränkungen für Peek
Definition bleiben bestehen.

Referenzimplementierungen:
- `/src/shared/includeContextUiProtocol.ts`
- `/src/server/lsp/includeContextUiState.ts`
- `/src/server/server.ts` (UI-Endpunkte und CodeLens-Befehl)
- `/src/client/includeContextPresentation.ts`
- `/src/client/extension.ts` (QuickPick und Statusleiste)
- `/src/client/tests/includeContextPresentation.test.ts`
- `/src/server/lsp/tests/includeContextUiState.test.ts`

---

## 0.3.6: Kontextübergreifende Unused-Diagnosen und Problems-Ansicht

Die Compileranalyse jeder Übersetzungseinheit bleibt unabhängig. Die
projektweite Diagnoseveröffentlichung darf jedoch gleichartige Diagnosen
physischer Includedateien zusammenfassen und gezielt Unused-Warnungen
reduzieren. Sie erzeugt dadurch keine gemeinsame Symboltabelle und verändert
keine Compilerergebnisse.

In der Problems-Ansicht steht die eigentliche Diagnose am Anfang. Bei
mehreren Kontexten wird die Anzahl der betroffenen Kontexte angehängt;
die vollständige Herkunft bleibt als `relatedInformation` verfügbar.
Inaktivitätsmarkierungen dürfen in der projektweiten Übersicht keine
physische Includedatei abdunkeln. Tatsächliche Warnungen bleiben sichtbar,
aber ohne das Tag `Unnecessary` in dieser Übersicht.

`collectCrossUnitUnusedFacts()` ermittelt aus veröffentlichten
Analyseergebnissen Fakten über physische Deklarationen. Die Identität
berücksichtigt URI, Diagnosecode, physischen Positionsbereich, Namen und
fachliche Signatur (bei Makros den Ersetzungstext, bei Symbolen unter
anderem die aufgelösten Typinformationen). Objektidentitäten aus
verschiedenen Workern sind hierfür ungeeignet. Makroerzeugte Namen, deren
physischer Quelltext nicht dem deklarierten Namen entspricht, werden
konservativ ausgeschlossen.

Der `DiagnosticPublicationManager` unterdrückt ausschließlich Warnungen
mit den expliziten Codes für unbenutzte Symbole bzw. Makros, wenn die
physische Deklaration eindeutig zugeordnet ist, mehrere Kontexte bekannt
sind und in mindestens einem gültigen Analyseergebnis eine entsprechende
Verwendung nachgewiesen ist. Weder Meldungstexte noch Namen allein sind
geeignete Identitäten. Beim Ersetzen oder Entfernen einer committed
Übersetzungseinheit werden die betroffenen Fakten neu zusammengeführt;
eine zuvor unterdrückte Warnung kann dadurch wieder erscheinen.

Diese Zusammenfassung ist eine Aufgabe der Diagnoseveröffentlichung,
nicht der semantischen Analyse und nicht der aktiven Kontextauswahl.

Referenzimplementierungen:
- `/src/server/lsp/crossUnitUnusedFacts.ts`
- `/src/server/lsp/diagnosticPublicationManager.ts`
- `/src/server/lsp/tests/crossUnitUnusedFacts.test.ts`
- `/src/server/lsp/tests/diagnosticsCrossUnit.test.ts`

---

# Dev_0_4: Semantische Korrekturen und Navigation (0.4.0)

Die in Dev_0_3 etablierte Analyseinfrastruktur bleibt Grundlage der
weiteren Entwicklung. Verbesserungen der Diagnosequalität und Navigation
verwenden vorhandene Compilerinformationen und die bestehende
kontextabhängige Analyseverwaltung.

## Textuelle Bezeichnung und Diagnoseposition trennen

Die Position eines Ausdrucks ist nicht notwendigerweise eine vollständige
textuelle Darstellung dieses Ausdrucks. `expressionSource()` liefert
weiterhin die für die Diagnose geeignete Quelltextposition. Die
Formatverträglichkeitsprüfung verwendet für die Meldung bei einem
`NameExpressionNode` dagegen den vollständigen Pfad seiner Namenssegmente
(z. B. `S.Inner.E`). Indexausdrücke werden dabei nicht dargestellt.

Es wird weder ein allgemeiner Ausdrucksformatter eingeführt noch das
AST- oder Typmodell für eine reine Verbesserung des Meldungstextes geändert.
Diagnosecodes, Schweregrade und Positionsbestimmung bleiben unverändert.

Referenzimplementierungen:
- `/src/server/semantic/formattedIoFormatCompatibility.ts`
- `/src/server/semantic/tests/formattedIoFormatExecution.test.ts`

## Explizite Undefinition als Navigationsziel

Ein nicht definiertes Makro kann entweder niemals definiert oder explizit
mit `#undef` aufgehoben worden sein. Diese Unterscheidung verändert nicht
die Auswertung von `#ifdef` und `#ifndef`, ist aber für Go to Definition
relevant.

Die `MacroTable` speichert getrennt von den gültigen Makrodefinitionen die
letzte wirksame Undefinitionsposition je Name. Ein erneutes `#define`
entfernt diese Position. Ein wirksames `#undef` speichert sie auch dann,
wenn keine Definition vorhanden war; die bisherige Warnung bleibt erhalten.
Inaktive Direktiven ändern den Zustand nicht.

Das Navigationsziel wird zum Auswertungszeitpunkt im
`PreprocessorConditionalBlock` als `macroUndefinitionLocation` festgehalten
und über den expliziten `AnalysisResultTransport` übertragen. Spätere
Änderungen der Makrotabelle dürfen ein früheres Navigationsziel nicht
verändern. Der Lookup berücksichtigt das konkrete Include-Vorkommen.

Eine Undefinition ist keine `MacroDefinition` und erzeugt keine künstliche
`MacroReference`. Hover, Makroexpandierung, Unused-Analyse und bedingte
Übersetzung bleiben unverändert. Bei einem niemals definierten Makro ohne
explizites `#undef` existiert weiterhin kein solches Navigationsziel.

Referenzimplementierungen:
- `/src/server/preproc/macroTable.ts`
- `/src/server/preproc/preprocessor.ts`
- `/src/server/preproc/preprocessorConditionalBlock.ts`
- `/src/server/preproc/preprocessorConditionalBlockStack.ts`
- `/src/server/preproc/preprocessorConditionalBlockLookup.ts`
- `/src/server/preproc/tests/macroReferencesLsp.test.ts`
- `/src/server/utility/transport/analysisResultTransport.ts`
- `/src/server/server.ts` (`onDefinition`)

## Konservative Erkennung von Include-Guards

Ein klassischer Include-Guard ist eine strukturelle Präprozessorkonstruktion,
für die eine Unused-Warnung auch bei nur einmaliger Einbindung nicht hilfreich
ist. Die Erkennung arbeitet auf den bereits vorhandenen Lexer-Tokens der
jeweiligen physischen Datei, vor der Entfernung inaktiver Zweige. Sie ist
unabhängig von Namenskonventionen und der aktuellen Makroumgebung.

Erkannt wird ausschließlich die konservative Ganzdatei-Form:

```pearl
#ifndef Guard
#define Guard
! Dateiinhalt
#endif
```

Das erste relevante Element muss `#ifndef` sein, unmittelbar gefolgt vom
`#define` desselben Namens ohne Ersetzungstext. Gewöhnliche Kommentare und
Leerzeilen sind zulässig, Compiler-Steuerkommentare gelten als relevanter
Quelltext. Der zugehörige `#endif` muss den gesamten übrigen Dateiinhalt
abschließen. Ein alternativer Zweig auf Guard-Ebene oder ein erneutes
`#define` bzw. `#undef` desselben Namens innerhalb des Guards verhindert
die Erkennung. Verschachtelte Bedingungen sind zulässig, werden aber
nicht selbst als Ganzdatei-Guard klassifiziert.

Insbesondere bleibt eine verschachtelte Defaultdefinition wie
`#ifndef InclDir` / `#define InclDir " "` / `#endif` ein gewöhnliches
Makro und unterliegt der normalen Unused-Analyse.

`detectIncludeGuard()` liefert die Position des exakten definierenden
Identifiers, nicht lediglich den Namen. Der Präprozessor ordnet dieser
Definition das optionale Attribut `isIncludeGuard` zu. Das Attribut wird
über den Worker-Transport erhalten. Der `UnusedMacroAnalyzer` unterdrückt
für diese Definition die Unused-Warnung, ohne eine Makroverwendung zu
simulieren. Andere Makros gleichen Namens werden dadurch nicht ausgenommen.
Die projektweite Unused-Reduktion und die Diagnoseveröffentlichung bleiben
unverändert. Im Zweifel wird keine Guard-Eigenschaft vergeben.

Die allgemeine, explizite Diagnoseunterdrückung über Kommentare ist eine
separate zukünftige Aufgabe; dieser Mechanismus legt deren Syntax und
Gültigkeitsbereich nicht fest.

Referenzimplementierungen:
- `/src/server/preproc/includeGuardDetector.ts`
- `/src/server/preproc/macroDefinition.ts`
- `/src/server/preproc/macroTable.ts`
- `/src/server/preproc/preprocessor.ts`
- `/src/server/preproc/unusedMacroAnalyzer.ts`
- `/src/server/preproc/tests/unusedMacroAnalyzer.test.ts`
- `/src/server/utility/transport/analysisResultTransport.ts`

## Navigation zur tatsächlich eingebundenen Datei

Go to Definition auf einer `#include`-Direktive oder ihrem Dateipfad führt
zum Anfang der tatsächlich eingebundenen Datei. Hierfür werden ausschließlich
die aufgelösten Include-Vorkommen des gültigen Analyseergebnisses verwendet.
Der LSP expandiert keine Pfadmakros und führt keine eigene Dateisuche durch.

`IncludeSite` erhält den optionalen `directiveEndOffset` als Ende des
physischen Direktivenbereichs ohne nachfolgende Trivia. Der Bereich ist
halboffen. Die bisherige stabile Identität eines Include-Vorkommens aus
URI, Direktivenanfang und Ziel-URI bleibt unverändert; der zusätzliche
Offset wird nicht Bestandteil der ID. Er wird über den Worker-Transport
übertragen.

`lookupIncludeTarget()` sucht ausschließlich direkte Kinder der ausgewählten
Include-Ausführung bzw. der Root-Übersetzungseinheit. Ohne eindeutigen
Elternkontext oder bei mehreren passenden Vorkommen wird kein Include-Ziel
geraten. Inaktive oder nicht erfolgreich aufgelöste Includes haben kein
solches Ziel. Die Include-Navigation hat innerhalb eines aufgelösten
Include-Pfads Vorrang vor der gewöhnlichen Makronavigation.

Die tatsächliche Navigation übernimmt über den bestehenden Mechanismus
den Kontext des gefundenen Zielvorkommens. Native Peek Definition verändert
den aktiven Kontext weiterhin nicht. Es wird kein zusätzlicher Client-Befehl
und kein unabhängiger Kontextzustand eingeführt.

Referenzimplementierungen:
- `/src/server/preproc/includeOccurrence.ts`
- `/src/server/preproc/preprocessor.ts`
- `/src/server/preproc/tests/includeOccurrences.test.ts`
- `/src/server/utility/transport/analysisResultTransport.ts`
- `/src/server/utility/transport/tests/analysisResultTransport.test.ts`
- `/src/server/server.ts` (Definition und navigationsbezogene Kontextübernahme)

## Referenzzugriffe und offene Regression

Bei `R = X` wird die Referenzvariable R beschrieben und die Adresse von X
verwendet. Bei `CONT R = 0` wird R gelesen, um das referenzierte Objekt zu
beschreiben. Die Adressverwendung verhindert konservativ unbegründete
Lese-/Schreibwarnungen für X, ohne eine allgemeine Alias-Analyse einzuführen.
Der zusätzliche Regressionstest sichert diese Zugriffsklassifikationen ab.

Offener Prüfpunkt (kein Release-Blocker für 0.4.0): Die in einem echten
Programm beobachtete Warnung, X werde gelesen, aber nirgends beschrieben,
ist im synthetischen Test nicht reproduzierbar. Der Produktivcode wurde
hierfür nicht verändert. Der Punkt bleibt auch bei Beginn von 0.4.1 offen
und wird bei erneuter Reproduktion gezielt untersucht.

Referenzimplementierungen:
- `/src/server/semantic/symbolAccessClassifier.ts`
- `/src/server/semantic/unusedSymbolAnalyzer.ts`
- `/src/server/semantic/tests/unusedSymbolAnalyzer.test.ts`


# Dev_0_5: Compilerinterne Präprozessordirektiven (0.5.0)

## Kontextspezifische Konstantenauflösung (Paket 01)

Die allgemeine Namensauflösung und die Namensauflösung in einem zwingenden
Konstantenkontext verwenden dieselben Symbole und Environments. Es gibt keinen
separaten Namensraum und keine zweite Konstantentabelle.

Die RTOS-UH-Compilerproben G02, G03 und D11 belegen, dass eine bereits
vereinbarte äußere FIXED-Konstante trotz eines gleichnamigen Wertparameters
in einem Konstantenkontext gefunden wird. In Laufzeitausdrücken bleibt dagegen
der Parameter maßgeblich. G06 bestätigt, dass ein Wertparameter ohne äußere
Konstante im Konstantenkontext unzulässig bleibt.

- `resolveSymbol()` behält die allgemeine Sichtbarkeitsregel bei.
- `resolveSymbolInConstantContext()` darf Wertparameter (`SymbolKind.Parameter`)
  überspringen, wenn die erste danach gefundene gleichnamige Vereinbarung eine
  bereits registrierte benannte Konstante ist. Andernfalls bleibt die normale
  Symbolbindung erhalten, insbesondere für Diagnosen und Navigation.
- Die Map `namedConstantValues` bleibt die einzige Quelle für die Eigenschaft
  und den Wert einer benannten Konstante. Der erwartete Typ wird erst im
  aufrufenden Resolver geprüft. IDENT-Parameter und sonstige Nichtkonstanten
  werden nicht übersprungen.
- Die optionale Konstantenauswertung allgemeiner Laufzeitausdrücke benutzt
  weiterhin die normale Namensauflösung. Sie darf insbesondere keine falschen
  statischen Feldgrenzenverletzungen erzeugen.
- Die Symbolbindung wird durch die Semantik bestimmt und vom LSP übernommen.
  Keine besondere Namensauflösung im LSP.

Die Anwendung derselben Suchregel auf andere benannte Konstantentypen sowie
mehrere verschachtelte Wertparameter ist eine vorläufige Verallgemeinerung;
das Verhalten des Originalcompilers ist dafür noch nicht separat belegt.
IDENT bleibt bis zu einer entsprechenden Compilerprobe unverändert.

Referenzimplementierungen:
- `/src/server/semantic/symbolResolver.ts`
- `/src/server/semantic/semanticAnalyzer.ts`
- `/src/server/semantic/tests/constantContextResolution.test.ts`

## AST-unabhängige Erzeugung des semantischen Zustands (Paket 02)

`SemanticAnalysisState` liegt als eigenständige Klasse in der Semantik. Der
Zustand einer Compilation kann bereits vor dem Parsen allein aus den
`SemanticAnalysisOptions` erzeugt werden. Der Konstruktor benötigt weder
AST-Wurzel noch Kommentare. Die Resolver und Evaluatoren erhalten weiterhin
denselben Zustand über ihre bestehenden Context-Schnittstellen. Symbol-,
Typ- und Konstantenidentitäten sowie Diagnosen werden unverändert gehalten.

Der `ProcedureParameterNameIndex` ist zusätzliche Präsentationsinformation
für Diagnosen, nicht Voraussetzung der Konstanten- oder Typsemantik. Der
`SemanticAnalyzer` erzeugt den Index wie bisher aus dem vollständigen AST
und den aktiven Blockkommentaren und übergibt ihn dem Zustand explizit mit
`setProcedureParameterNameIndex()`. Ohne Index werden Aktualparameter in
Diagnosen anhand ihrer Position bezeichnet; mit Index gelten die bisherigen
Namensangaben. Bereits gespeicherte Ergebnisse werden durch das Setzen des
Index nicht ersetzt oder erneut ausgewertet.

`SemanticAnalyzer.analyze()` behält seine öffentliche Schnittstelle und die
bisherige Reihenfolge der Verarbeitung bei. In diesem Arbeitspaket erzeugt
der Analyzer den Zustand weiterhin selbst. Die Auslagerung erlaubt seine
spätere frühere Erzeugung, führt aber noch keine vorgezogene Indizierung,
Scope-Verwaltung oder Deklarationssemantik ein. AST-unabhängige Erzeugung
bedeutet nicht, dass alle Operationen ohne vollständige Indizes zulässig
sind. Insbesondere Vorwärtsreferenzen und abschließende Prüfungen benötigen
weiterhin ihre bisherigen Voraussetzungen.

`SemanticContext` bleibt das abschließende Compilerergebnis. Der veränderliche
Arbeitszustand wird weder dem LSP noch dem Worker-Rücktransport zugänglich
gemacht.

Referenzimplementierungen:
- `/src/server/semantic/semanticAnalysisState.ts`
- `/src/server/semantic/semanticAnalyzer.ts`
- `/src/server/semantic/procedureParameterNameIndex.ts`
- `/src/server/semantic/tests/semanticAnalysisState.test.ts`

## Wiederverwendbare DCL- und TYPE-Semantik (Paket 03)

`DeclarationAnalyzer` verarbeitet einzelne DCL- und TYPE-Knoten ohne
Traversierung eines vollständigen AST. Er besitzt keinen eigenen semantischen
Zustand. Die Operationen erhalten denselben `SemanticAnalysisState` sowie
entweder den aktuellen `Scope` (Indizierung) oder das aktuelle `Environment`
(semantische Verarbeitung). Der Analyzer verwendet unverändert die
vorhandenen Typ-, Initialisierungs- und Konstantenresolver.

Die Schnittstelle trennt weiterhin Indizierung und semantische Verarbeitung:

- `indexDclDeclaration()` und `indexTypeDeclaration()` erfassen die
  Deklarationen wie bisher in den gemeinsamen Indizes. Die Indizierung
  allein führt ein Symbol noch nicht in ein Environment ein.
- `analyzeDclDeclaration()` und `analyzeTypeDeclaration()` verarbeiten
  bereits indizierte Deklarationen und liefern das fortgeschriebene
  Environment. Die Initialisierung eines DCL-Objekts erfolgt vor seiner
  Sichtbarkeit; TYPE-Symbole behalten ihre bei der Indizierung erzeugte
  Identität. Auch DATION, SEMA und BOLT innerhalb von DCL verwenden
  denselben bisherigen Verarbeitungspfad.
- Die aufrufende Komponente ist für die Reihenfolge, die notwendige
  Indizierung, Scope-Verwaltung und die übergreifenden Prüfungen
  verantwortlich. Insbesondere werden die bisherigen Shadowing-Entscheidungen
  (`rejectedDataDeclarations`) übernommen, nicht im DeclarationAnalyzer
  erneut getroffen. Für REF-Vorwärtsreferenzen müssen die benötigten
  TYPE-Indizes vorhanden sein. Erforderliche Modulkonfigurationen sind
  weiterhin vor der jeweiligen semantischen Operation bereitzustellen.

Die direkten Indizierungs- und Analyseoperationen sind keine allgemein
idempotenten Operationen. Die gezielte Wiederverwendung frühzeitig
verarbeiteter Deklarationen erfolgt über die in Paket 05 beschriebenen
Schnittstellen. Es gibt noch keine selektive vorgezogene Semantik im
regulären Compilerablauf.

Die Funktionen `createEnvironment()` und `introduceSymbol()` liegen in
`environment.ts` und erhalten die unveränderliche Verkettung der bisherigen
Environment-Zustände. `MutableScope` beschreibt die bereits vorhandene
interne Veränderlichkeit der Symbolliste; `Scope` bleibt die readonly
Sicht auf das Ergebnis. Die Suche im aktuellen Scope
(`resolveSymbolInCurrentScope()`) liegt im `symbolResolver.ts` und benutzt
dieselbe interne Suche wie die allgemeine und kontextspezifische Auflösung.
Gemeinsame Deklarationshilfsfunktionen für GLOBAL, DATION und enthaltene
Synchronisationsobjekte werden auch für SPC bzw. Formalparameter verwendet.

Der `SemanticAnalyzer` steuert weiterhin die vollständige Indizierung,
Shadowing- und Schleifenvariablenprüfung, Modulkonfiguration und AST-Traversierung
in derselben Reihenfolge. SPC, PROC, TASK sowie andere Vereinbarungen bleiben
in seiner Verantwortung; der Parser, AST, LSP und Worker-Transport bleiben
unverändert. Dieses Paket führt keine neuen Sprachregeln ein.

Referenzimplementierungen:
- `/src/server/semantic/declarationAnalyzer.ts`
- `/src/server/semantic/semanticAnalyzer.ts`
- `/src/server/semantic/environment.ts`
- `/src/server/semantic/scope.ts`
- `/src/server/semantic/symbolResolver.ts`
- `/src/server/semantic/tests/declarationAnalyzer.test.ts`

## Schrittweise strukturelle Indizierung und Scope-Erzeugung (Paket 04)

`DeclarationIndexer` enthält die strukturelle Indizierung eines einzelnen
AST-Knotens. `indexNode()` erhält den umgebenden Scope und liefert den für
seine Kinder geltenden Scope. Die rekursive Traversierung und die Reihenfolge
der Verarbeitung bleiben im `SemanticAnalyzer`. Die DCL- und TYPE-Indizierung
wird weiterhin an `DeclarationAnalyzer` delegiert. `DeclarationIndex`,
`TypeIndex` und `SystemObjectIndex` bleiben unverändert und sind die einzigen
jeweils zuständigen Indizes.

Ein Scope kann mit `createScope(kind, parent)` bereits vor der Erzeugung
seines AST-Knotens angelegt werden. Mit `associateScope()` wird der vorhandene
Scope später dem fertiggestellten Knoten zugeordnet (`state.scopes`). Die
Zuordnung prüft die Scope-Art und verhindert den Austausch einer bereits
vorhandenen Zuordnung. Der aufrufende Verarbeitungsschritt verwaltet den
aktuell gültigen Scope; es wird kein zweiter Scope-Baum und kein zusätzlicher
Scope-Stack in der Semantik eingeführt. IF und andere Anweisungen ohne eigenen
Scope behalten den umgebenden Scope.

PROC- und TASK-Köpfe können mit `indexProcedureHeader()` und
`indexTaskHeader()` ohne vollständigen Deklarationsknoten im umgebenden
Scope indiziert werden. `indexFormalParameters()` erfasst die Parameter
im PROC-Scope anhand der bereits vorhandenen Parameterknoten;
`indexLoopControlVariable()` erfasst die FOR-Variable anhand ihres
SourceValue im Schleifen-Scope. Die zurückgegebenen PROC-, TASK- und
FOR-Symbole werden später vom Aufrufer dem vollständigen AST-Knoten in den
vorhandenen Maps des SemanticAnalysisState zugeordnet. Dies geschieht im
bisherigen Ablauf weiterhin unmittelbar. Die Operationen ändern kein
Environment. Insbesondere macht die Indizierung allein kein Symbol im
regulären sequentiellen Namenskontext sichtbar. Die Signaturauflösung bleibt
Teil der regulären Semantik.

Die Konfliktprüfung für DCL und FOR ist in `declarationConflictValidator.ts`
zentralisiert. `checkDataDeclarationShadowing()` und
`checkLoopControlVariable()` prüfen einen erfolgreich indizierten Namen gegen
die aktuell vorhandenen äußeren Deklarationen. Ein erkannter Konflikt wird
wie bisher in der zuständigen Rejection-Menge vermerkt. Wiederholte Prüfungen
bereits abgelehnter Namen erzeugen keine zweite Diagnose. Ein bisher nicht
erkannter Konflikt bleibt bis zur vollständigen Indizierung offen; die
bisherigen globalen Prüfungen verwenden dieselben Einzeloperationen. Eine
später gefundene nähere äußere Deklaration ändert eine bereits ausgegebene
Konfliktdiagnose derzeit nicht. Die Behandlung frühzeitig ausgewerteter
Deklarationen, die erst nachträglich als konfliktbehaftet erkannt werden,
ist als vorläufige Recovery-Regel in Paket 05 beschrieben; insbesondere
wird eine frühere Direktivenentscheidung nicht rückwirkend verändert. Formalparameter selbst werden
weiterhin nicht dieser Shadowing-Regel unterworfen.

Der reguläre Compiler verwendet weiterhin zunächst die vollständige
Indizierung, danach DCL-Shadowing- und FOR-Prüfungen, Labelauflösung,
Modulkonfiguration und reguläre semantische Analyse. Es gibt noch keinen
frühen Durchlauf im produktiven Compiler. Die direkten Indizierungsoperationen für einzelne Deklarationsköpfe dürfen
nicht erneut aufgerufen werden; bereits abgeschlossene Einzelknoten werden
von `indexNode()` gemäß Paket 05 wiederverwendet.

SPC wird aufgrund seiner Beziehungen zu späteren Definitionen wie bisher
in der regulären Semantik behandelt und nicht pauschal in den bisherigen
Deklarationsindex aufgenommen. Die frühzeitige Erfassung der SPC-Namen
und der Behandlung von Labels (bisher nach der strukturellen Indizierung)
bleibt vor der Integration des internen Präprozessors zu klären. Der
SYSTEM-Index bleibt getrennt; die Erfassung des für DEFINE vor MODULE
benötigten übergeordneten Scopes sowie die Sichtbarmachung der frühzeitig
indizierten Namen erfolgen in späteren Arbeitspaketen. Es werden keine
neuen Sprachregeln, AST-Knoten oder Scope-Arten eingeführt.

Referenzimplementierungen:
- `/src/server/semantic/declarationIndexer.ts`
- `/src/server/semantic/declarationConflictValidator.ts`
- `/src/server/semantic/scope.ts`
- `/src/server/semantic/semanticAnalyzer.ts`
- `/src/server/semantic/tests/declarationIndexer.test.ts`


## Wiederverwendung vorgezogener semantischer Ergebnisse (Paket 05)

Der `SemanticAnalyzer` bietet neben dem unveränderten `analyze(root,
comments, options)` den Einstieg `analyzeWithState(root, state, comments)`.
Dieser vervollständigt einen bereits vorhandenen `SemanticAnalysisState`.
Er übernimmt dessen Analyseoptionen; der Zustand gehört zu genau einer
Compilation und darf nur einmal in die abschließende Analyse eintreten.
Der Aufrufer muss dieselben AST- und SourceValue-Instanzen verwenden; die
frühzeitig erfassten Knoten und Informationen müssen zum finalen AST gehören.
Der produktive Compiler verwendet weiterhin `analyze()` ohne frühen Durchlauf.

### Strukturelle Indizierung

`DeclarationIndexer.indexNode()` hält für abgeschlossene strukturelle
Einzelknotenoperationen deren AST-Identität und umgebenden Scope in
`state.indexedNodes` fest. Eine erneute Indizierung desselben Knotens im
selben Scope übernimmt die vorhandenen Einträge und führt die Operation nicht
nochmals aus. Die Kinder sind unabhängig davon zu traversieren. Bereits
zugeordnete Scopes werden auch bei noch nicht indizierten Knoten übernommen;
Scope-Identität und Elternbeziehung müssen übereinstimmen. Bei vorab
indizierten Köpfen ordnet der Aufrufer zunächst den Scope und die Symbole
wie in Paket 04 zu und vermerkt anschließend die abgeschlossene Indizierung
mit `recordIndexedNode()`. Dieser Vermerk setzt die vollständige Ausführung
aller betreffenden Kopfoperationen voraus, auch bei zurückgewiesenen Namen.
Die einzelnen Kopfoperationen selbst werden nicht idempotent gemacht.

### Deklarationssemantik und Environments

`DeclarationAnalyzer.analyzeEarlyTypeDeclaration()` und
`analyzeEarlyDclSentence()` verwenden die bestehenden fachlichen
Analyseoperationen. Der vollständige DCL-Knoten muss zuvor indiziert sein;
seine Sätze können jedoch einzeln früh ausgewertet oder zurückgestellt werden.
Vor der frühen DCL-Verarbeitung wird die vorhandene unmittelbare
Shadowing-Prüfung verwendet. Der Aufrufer wählt die geeigneten Deklarationen
und gewährleistet alle Voraussetzungen (vollständige relevante Namens- und
Scope-Informationen, korrekte Modulkonfiguration, keine noch benötigte
Vorwärtsauflösung oder andere ausstehende Semantik). Die Auswahl und die
Sicherstellung dieser Voraussetzungen sind nicht Bestandteil dieses Pakets.
Die neuen Methoden dürfen nicht als allgemeine frühe Analyse beliebiger
DCL-/TYPE-Konstrukte verstanden werden.

`state.earlyDeclarations` hält ausschließlich den Scope und die geordneten
Referenzen auf die in einer frühen Operation tatsächlich ins Environment
eingeführten Symbole fest. Auch erfolglose Operationen ohne neu eingeführte
Symbole erhalten einen Eintrag. Typdefinitionen, benannte Konstanten,
Initialwerte, Symbolbindungen und Diagnosen verbleiben in ihren bereits
vorhandenen fachlich zuständigen Maps bzw. der Diagnoseliste. Es gibt keine
zweite Symboltabelle und keine Speicherung der vollständigen frühen
Environment-Kette.

Bei der regulären Traversierung wird das Environment wie bisher von Grund
auf aufgebaut. An der Position einer bereits analysierten TYPE-Vereinbarung
oder eines DCL-Satzes wird ausschließlich die dort dokumentierte
Symboleinführung wiederholt; dabei werden dieselben Symbolobjekte verwendet.
Die fachliche Auswertung, das Eintragen in `scope.symbols`, die Bindungen
und die Erzeugung der Diagnosen werden nicht erneut durchgeführt. Dadurch
werden früh ausgewertete Konstanten nicht schon aufgrund ihrer Existenz im
Arbeitszustand vor ihrer Quelltextposition sichtbar. Noch nicht analysierte
DCL-Sätze werden wie zuvor vollständig verarbeitet. Reihenfolge der
Diagnosen und der internen Symbollisten kann im Zwei-Durchlauf-Fall von der
bisherigen Reihenfolge abweichen; diese Listen bilden nicht die sequentielle
Sichtbarkeit ab. Die Sichtbarkeit bleibt Aufgabe der Environments.

Bereits vorhandene PROC-, TASK- und FOR-Indizierung wird übernommen. Die
vollständige Prozedursignatur und Parametertypen werden weiterhin erst in der
regulären Semantik bestimmt. Die bisherige Ersetzung der vorläufigen
Symbolinstanzen bei PROC/Parametern bleibt bestehen. Bereits früh erzeugte
Parameterbindungen (z.B. an einen als Konstante unzulässigen Wertparameter)
werden analog zu PROC auf das endgültige Parametersymbol umgebunden.

### Recovery bei erst spät erkanntem Shadowing

Als vorläufige Recovery-Entscheidung bleiben die tatsächlich früh
ermittelten Konstanten, Bindungen und ihre Sichtbarkeit bei einem erst in
der vollständigen Indizierung erkannten Shadowing-Konflikt erhalten.
Der Konflikt wird wie bisher diagnostiziert und der betroffene Name in der
Ablehnungsmenge vermerkt. Die frühe Deklaration wird weder erneut ausgewertet
noch rückwirkend aus dem Environment entfernt. Dies ist keine Anerkennung
als sprachlich gültige Deklaration; die bereits auf ihr beruhenden
Parserentscheidungen sollen aber konsistent nachvollziehbar bleiben.
Die Regel gilt nur für bereits früh analysierte Deklarationen; die reguläre
Semantik ohne frühen Durchlauf bleibt unverändert. Die Recovery-Regel ist
vor der produktiven Parserintegration gemeinsam zu überprüfen.

Die Paket-05-Tests simulieren einen ersten Durchlauf auf ausgewählten
fertigen AST-Knoten und schließen die Compilation mit dem gleichen Zustand
ab. Die Parseranbindung, die vollständige frühe Erfassung aller Namensarten
(insbesondere SPC und Labels), die frühe Modulkonfiguration und die
konkrete Auswahl zulässiger vorgezogener Operationen bleiben offen. Es
werden noch keine internen Direktiven verarbeitet.

Referenzimplementierungen:
- `/src/server/semantic/semanticAnalyzer.ts`
- `/src/server/semantic/semanticAnalysisState.ts`
- `/src/server/semantic/declarationIndexer.ts`
- `/src/server/semantic/declarationAnalyzer.ts`
- `/src/server/semantic/tests/earlySemanticReuse.test.ts`


## Koordination der selektiv vorgezogenen Semantik (Paket 06)

`EarlySemanticPass` organisiert einen ersten, quelltextgeordneten Durchlauf
auf demselben `SemanticAnalysisState`, den der `SemanticAnalyzer` danach
mit `analyzeWithState()` vervollstaendigt. Die Klasse ist kein zweiter
fachlicher Analyzer und kennt weder Parser noch Tokenstream. Sie traversiert
keinen AST. Der Aufrufer meldet semantisch relevante Grammatikgrenzen,
vollstaendige Einzelproduktionen und Scope-Wechsel. Der produktive
Compilerablauf verwendet weiterhin `analyze()` ohne fruehen Durchlauf.

### Scope-Lebenszyklus und Sichtbarkeit

`enterModule`, `enterProcedure`, `enterTask`, `enterBlock` und
`enterRepetition` erzeugen die Scope- und Environment-Strukturen mit den
vorhandenen gemeinsamen Operationen. Die PROC-/TASK-Kopf-Indizierung und
die Indizierung der Formalparameter bzw. FOR-Variablen erfolgen wie in
Paket 04; die zugelassenen Kopf-Symbole werden zum korrekten Zeitpunkt im
Environment sichtbar. Die regulaere Signatur- und Typaufloesung bleibt
im zweiten Durchlauf. Unmittelbar erkennbare FOR-Konflikte werden durch
den vorhandenen Validator behandelt. Ein IF oder CASE eroeffnet keinen
zusaetzlichen Scope.

`leaveScope(node)` ordnet den bereits vorhandenen Scope und seine
Kopfsymbole dem fertiggestellten AST-Knoten zu und vermerkt die abgeschlossene
strukturelle Indizierung (Paket 05). Das aeussere Environment wird wieder
aktuell; die inneren Symbole bleiben im Arbeitszustand fuer den LSP erhalten.
Kopf- und AST-Instanzen bzw. die betreffenden SourceValues muessen
uebereinstimmen. `finish()` prueft, dass alle Scopes geschlossen sind.
Alle Ereignisse muessen in Quelltextreihenfolge und mit denselben
AST-/SourceValue-Instanzen erfolgen, die spaeter abgeschlossen werden.
Ein inkonsistenter Aufruf ist ein Infrastrukturfehler, kein Sprachfehler.

### Auswahl und semantische Voraussetzungen

`processNode()` indiziert einzelne Nicht-Scope-Produktionen mit dem
`DeclarationIndexer`. Vollstaendige DCL-Knoten werden indiziert, ihre Saetze
werden in Quelltextreihenfolge einzeln ausgewaehlt. Der vorhandene
Shadowing-Validator prueft auch zurueckgestellte DCL-Namen auf bereits
bekannte Konflikte. Die Gesamtpruefung im zweiten Durchlauf bleibt erhalten.

Vorgezogen werden zunaechst skalare TYPE-Vereinbarungen auf Modulebene
und deren einfache Alias-Ketten sowie skalare DCL-Saetze mit INV und INIT,
sofern alle fuer ihre Verarbeitung notwendigen Informationen zur Verfuegung
stehen. Die Auswahl ist konservativ, keine zweite Implementierung der
Sprachregeln fuer benannte Konstanten. Insbesondere koennen auch skalare
FLOAT- und CHAR(n)-Initialisierungen analysiert werden; allein der
`InitializationResolver` entscheidet ueber das Registrieren eines gueltigen
benannten Konstantenwerts. Lokale TYPE-Vereinbarungen, Felder, komplexe
Typen und die uebrige Deklarationssemantik bleiben zurueckgestellt.
Die bestehende Semantik (einschliesslich ihrer noch offenen Sprachdetails
wie LENGTH und FIXED-Wertebereichspruefung) bleibt unveraendert.

Ein `IndexedDeclaration` fuer DCL enthaelt zusaetzlich die Referenz auf
seinen syntaktischen DCL-Satz. Damit laesst sich ohne Erzeugung eines
unvollstaendigen DataObjectSymbol feststellen, ob eine indizierte
Vereinbarung ueberhaupt als benannte Konstante in Betracht kommt.
Die eigentliche Bedeutung, Werte und Typen werden nicht im Index gespeichert.

Vor der vorgezogenen Analyse wird ausschliesslich die Verfuegbarkeit der
relevanten Namensinformationen geprueft: Referenzen in einfachen Typen,
konstanten FIXED-Ausdruecken und identifierwertigen INIT-Elementen duerfen
nicht versehentlich ueber noch nicht semantisch verarbeitete Vereinbarungen
hinweg aufgeloest werden. Die Vorpruefung benutzt den bestehenden
DeclarationIndex und die Environments. Sie erzeugt weder Diagnosen noch
Bindings und wertet keine Ausdruecke aus. Namen spaeterer DCL-Saetze derselben
Produktion werden dabei nicht als bereits vorhandene Voraussetzungen
behandelt. Bereits abgeschlossene, auch fehlgeschlagene fruehe Auswertungen
werden nicht als ausstehend betrachtet. Unbekannte Namen, fuer die keine
zurueckgestellte relevante Vereinbarung existiert, werden weiterhin durch
die gewoehnliche Semantik diagnostiziert. Die regulaeren Resolver bleiben
fuer die tatsaechliche Aufloesung und Auswertung zustaendig.

`lookupConstant()` ist eine noch diagnostikfreie Abfrage fuer die
zukuenftige Direktivenverarbeitung. Sie verwendet die Konstantenkontext-
Aufloesung aus Paket 01 und die vorhandene `namedConstantValues`-Map:

- `constant`: das bestehende Symbol und sein tatsaechlicher Konstantenwert;
- `not-constant`: kein Konstantenwert, auch wenn ein eindeutig nicht als
  benannte Konstante infrage kommender Name bisher nur indiziert wurde;
- `unknown`: kein sichtbares semantisches Symbol und keine relevante
  ausstehende Vereinbarung;
- `deferred`: eine fuer die Entscheidung benoetigte Information oder
  eine noch nicht geklaerte Namenskonfliktentscheidung steht aus.

`deferred` darf nicht als sprachlich bewiesenes FALSE interpretiert werden.
Die konkrete Recovery fuer Direktiven sowie die Bindung der in ihnen
enthaltenen SourceValues gehoeren zur spaeteren Direktivenimplementierung.
Es entstehen keine Ersatz-Konstanten und keine allgemeinen unvollstaendigen
DataObjectSymbols. Falls z.B. eine ansonsten geeignete INV-DCL auf eine
nur indizierte gewoehnliche Variable verweist, wird der ganze Satz fuer die
regulaere Analyse zurueckgestellt; so bleiben korrekte Diagnosen und
Navigation erhalten. Diese Einschraenkung ist vor der produktiven
Parserintegration besonders zu beachten.

### SPC, Labels und SYSTEM

SPC- und Labelnamen werden als vorlaeufige Namensreservierungen im
vorhandenen `DeclarationIndex` erfasst. Eine Reservierung ist gerade kein
akzeptierter Deklarationseintrag und erzeugt kein Symbol. SPC-/Definitions-
Beziehungen und die abschliessende Label-/GOTO-Aufloesung bleiben unveraendert
im zweiten Durchlauf. Labelnamen koennen bereits vor der vollstaendigen
Produktion ueber `reserveLabels()` erfasst werden (z.B. vor BEGIN).
Konkurriert ein solcher Name mit einem moeglichen Konstantennamen, wird
keine ungesicherte fruehe Entscheidung getroffen. Reine SPC-/Labelnamen
sind keine benannten Konstanten. Die Reservierungen werden von der regulaeren
Indizierung und ihren Konfliktregeln nicht als akzeptierte Eintraege behandelt.
Die genaue fruehe Konfliktbehandlung dieser Sonderfaelle ist noch offen;
insbesondere wird die bisherige SPC-/Definitionsprioritaet nicht geaendert.
SYSTEM-Objekte verbleiben in ihrem bisherigen eigenen SystemObjectIndex.

### Modulsteuerung

`resolveModuleHeaderControls()` wertet die vor MODULE befindlichen
Steuerproduktionen aus, ohne den Modulrumpf oder MODEND zu benoetigen.
Die bisherige Verarbeitung der Einstellungen (P, S/SC, MODE, SETLINE,
MAXERR) ist unveraendert. Die resultierende `ModuleConfiguration` steht
bereits beim Moduleintritt ueber `moduleConfigurationsByScope` zur
Verfuegung, insbesondere die Zeitaufloesung fuer CLOCK und DURATION.
Der Header-Ergebnisdatensatz wird beim Scope-Austritt dem fertigen Modul
zugeordnet. Der zweite Durchlauf verwendet dasselbe Ergebnis und fuegt die
Header-Diagnosen einmal in der regulaeren Diagnosephase hinzu. Die
MODEND-DEBUG-Pruefung erfolgt weiterhin erst dann. Die Header-Identitaet
wird bei der Uebernahme anhand der SourceValue-/AST-Identitaet geprueft.
Der `SemanticContext` erstellt wie bisher seine eigene Ergebnissicht.

### Noch offene Grenzen

Die bisherige vorlaeufige Recovery-Regel fuer erst spaet erkannte
Shadowing-Konflikte aus Paket 05 bleibt unveraendert. Die konkrete fruehe
Semantik von SPC-/Labelkonflikten, die Behandlung noch nicht verfuegbarer
Konstanten in Direktiven, der uebergeordnete Bereich fuer DEFINE vor MODULE,
vordefinierte Compilerkonstanten, Parser-Synchronisation, Lookahead und
interne Praeprozessordirektiven werden noch nicht implementiert.
Die Paket-06-Tests simulieren die Ereignisse auf vorhandenen AST-Knoten;
es gibt noch keine Anbindung an die produktive Parserpipeline.

Referenzimplementierungen:
- `/src/server/semantic/earlySemanticPass.ts`
- `/src/server/semantic/declarationIndex.ts`
- `/src/server/semantic/declarationAnalyzer.ts`
- `/src/server/semantic/moduleControlResolver.ts`
- `/src/server/semantic/semanticAnalysisState.ts`
- `/src/server/semantic/semanticAnalyzer.ts`
- `/src/server/semantic/tests/earlySemanticPass.test.ts`

## Dev_0_5, Paket 07: Parser-Ereignisse und produktiver Zwei-Durchlauf-Ablauf

### Verantwortlichkeiten und Ereignisschnittstelle

`Validator.analyze()` erzeugt vor dem Parser einen `EarlySemanticPass` mit
seinem compilationspezifischen `SemanticAnalysisState` und den bisherigen
Analyseoptionen. Der Parser erhaelt optional `ParserSemanticEvents`, nicht
den Arbeitszustand und keine Resolver. `EarlySemanticPass` erfuellt diese
Schnittstelle strukturell. Die Parser-Schicht hat keine Laufzeitabhaengigkeit
von der Semantik und liest keine semantischen Ergebnisse. Parser ohne
Ereignisempfaenger (insbesondere isolierte Grammatiktests) bleiben moeglich.

Die Ereignisse werden synchron an den verbindlich verarbeiteten
Grammatikproduktionen ausgeloest, nicht bei der Tokenbeschaffung:

- MODULE/SHELLMODULE: Eintritt nach dem Modulkopf, Austritt mit dem fertigen
  Modul; die vorhergehenden Compilersteuerproduktionen werden in
  Quelltextreihenfolge und mit denselben AST-Instanzen uebergeben.
- PROC/TASK: Eintritt nach dem vollstaendigen oder wiederhergestellten Kopf,
  vor `BodyParser`; Austritt mit dem fertiggestellten Deklarationsknoten.
  Die Kopf-SourceValues (insbesondere TASK MAIN) werden nicht erneut erzeugt.
- BEGIN und REPEAT: Eintritt vor dem Rumpf; bei REPEAT erst nach der
  Verarbeitung des Schleifenkopfs. IF/CASE erzeugen keine neuen Scopes.
- SYSTEM-Deklarationen, TYPE, DCL, SPC und FORMAT: Uebergabe nach Abschluss
  der jeweiligen Produktion, sofern ihr Knoten im AST verbleibt. Es wird
  nicht innerhalb eines DCL-Satzes oder Ausdrucks ein Ereignis ausgeloest.
- Labels: Reservierung unmittelbar nach dem grammatisch erkannten Doppelpunkt,
  noch vor der Verarbeitung der gelabelten Anweisung. Der endgueltige
  LabeledStatementNode wird nicht erneut als Deklaration verarbeitet.

Die Ereignisse werden auch bei der vorhandenen syntaktischen Recovery
paarig geliefert. Fehlendes END/MODEND beendet den Scope mit dem
wiederhergestellten AST-Knoten. Eine in IF/CASE unzulaessige, vom Parser
verworfene Deklaration wird nicht an den fruehen Durchlauf gemeldet. Die
Semantik entscheidet weiterhin selbst ueber die Auswahl und Zulassigkeit
vorgezogener Operationen. Die bestehenden Grammatik- und AST-Strukturen
werden nicht veraendert.

`ModuleSettingNode` ist als gemeinsame syntaktische Typvereinigung im
AST-Verzeichnis definiert. `moduleControlResolver.ts` exportiert den Typ
weiterhin, sodass bisherige Importe gueltig bleiben. Die
`TranslationUnitParser`-Liste der noch nicht einem Modul zugeordneten
Einstellungen wird nach jedem Modul geleert, auch bei Parser-Recovery.
Die spaetere Modulpruefung ueberprueft wie in Paket 06 deren Identitaet.

### Lookahead und Synchronisation

`LookaheadTokenStream` bleibt ein reiner Roh-Token-Puffer. `current()`,
`peek()` und `next()` haben keine compilerinterne semantische Wirkung.
Die Ereignisse werden an den Grammatikgrenzen ausgefuehrt und nicht von
Token-Leseoperationen abhaengig gemacht. Das Vorabholen einer Folgeproduktion
kann daher vor dem Abschluss der vorherigen Produktion stattfinden, ohne
bereits semantische Operationen fuer die Folgeproduktion auszufuehren.
Temporaere ParserContexts (z.B. fuer StatementExpressionParser) erhalten
keinen Ereignisempfaenger. Die Tests holen absichtlich alle Roh-Tokens
vor dem Parsen ab und pruefen danach die sichtbaren Konstanten an den
realen Deklarationsereignissen.

Paket 07 enthielt noch keine Direktiven-Barriere im Tokenstream. Die in
Paket 08a.2b eingefuehrte Grenze ist im Abschnitt "Direktiven-Barriere"
beschrieben. Fuer die weitere Direktivenverarbeitung muss festgelegt werden, wie interne Direktiven als noch nicht ausgefuehrte
Syntax erkannt werden, wie die Steuerung an den erlaubten Grammatikgrenzen
erfolgt und wie ein inaktiver oder neu eingebundener Textbereich behandelt
wird. Insbesondere darf das Vorabholen einer internen Direktive nicht deren
Auswertung ausloesen. Die vorhandene externe Preprozessor-Verarbeitung bleibt
von dieser Anforderung fachlich getrennt und unveraendert.

### Abschluss des zweiten Durchlaufs

Der produktive Ablauf verwendet jetzt `early.finish()` und
`SemanticAnalyzer.analyzeWithState()` fuer denselben AST und denselben
Arbeitszustand. Compilerseitige Blockkommentare werden wie bisher fuer den
Parameterindex uebergeben; externe Makros, Includes und Source-Mapping
bleiben unveraendert. Die restliche Analyse (Symbolreferenzen, Compilersteuer-
kommentare, Verwendungsanalyse, LSP und Worker-Transport) erhaelt weiterhin
den regulaeren `SemanticContext` und wird nicht um eine zweite Ergebnissicht
erweitert.

Diagnosen koennen durch die fruehe Auswertung in einer anderen Reihenfolge
entstehen. Die Reihenfolge zwischen unterschiedlichen Analysephasen wird
nicht kuenstlich wiederhergestellt; Diagnoseinhalt, Code, Schwere und Ort
sind fuer die Vergleiche massgeblich. Die vorlaeufige Recovery-Regel aus
Paket 05 fuer erst spaet erkannte Shadowing-Konflikte ist jetzt auch im
produktiven Ablauf wirksam. Sie muss vor der Direktivenintegration noch
fachlich bestaetigt werden. Die uebrigen in Paket 06 beschriebenen offenen
Konstanten-, SPC-/Label- und Konfigurationsfragen werden nicht durch die
Parseranbindung geloest. Insbesondere ist noch keine Verarbeitung von
DEFINE vor MODULE oder vordefinierten Compilerkonstanten vorhanden.

Referenzimplementierungen:
- `/src/server/parser/parserSemanticEvents.ts`
- `/src/server/parser/parser.ts`
- `/src/server/parser/parserContext.ts`
- `/src/server/parser/module/translationUnitParser.ts`
- `/src/server/parser/module/moduleParser.ts`
- `/src/server/parser/problem/problemPartParser.ts`
- `/src/server/parser/problem/statements/bodyParser.ts`
- `/src/server/parser/lookaheadTokenStream.ts`
- `/src/server/validation/validator.ts`
- `/src/server/semantic/tests/parserEarlySemanticPass.test.ts`
- `/src/server/validation/tests/externalPreprocessorPipeline.test.ts`
- `/src/server/validation/tests/expandedParameterComments.test.ts`

## Paket 08b: Uebergeordneter Scope und vordefinierte Compilerkonstanten

Der semantische Zustand besitzt pro Compilation einen `ScopeKind.TranslationUnit`
und ein initiales Environment, bereits vor MODULE. Die bisherigen ScopeKind-
Ordinalwerte bleiben unveraendert. MODULE-Scopes sind Kinder dieses Scopes;
der erste Durchlauf kehrt nach jedem Modul zum aeusseren Environment zurueck.
`finish()` prueft, dass alle grammatischen Scopes geschlossen sind, nicht dass
das Environment undefined ist. Reguläre Deklarationen sind weiterhin nur in
ihren bisherigen Grammatikpositionen zulaessig. Mehrere Module in einer
Uebersetzungseinheit bleiben ein Recovery-Fall; ihre lokalen Namen gelangen
nicht in den TranslationUnit-Scope.

Der zweite Durchlauf verwendet denselben TranslationUnit-Scope und dasselbe
initiale Environment als Ausgangspunkt seiner Traversierung. Es gibt keinen
zusaetzlichen Symbolindex. Die vor MODULE definierten Benutzerkonstanten
werden erst in Paket 08c eingefuehrt; dabei muss die Sichtbarkeit im zweiten
Durchlauf in Quelltextreihenfolge fortgeschrieben werden, nicht aus einem
spaeteren Endzustand des ersten Durchlaufs.

### Compilerfamilie

Die Wahl des Compilerprogramms ist nicht die Wahl des Zielprozessors P=.
RTOS-UH-Handbuch Abschnitt 5.1.1, S. 279, nennt P_68K und P_PPC als bereits
vor einer Prozessorsteueranweisung benutzbare benannte Konstanten. Das
PowerPC-Listing des HTTP-Servers bestaetigt P_PPC als vorhanden und P_68K
als nicht vorhanden. Die Compilerfamilie wird deshalb vor dem Parser
festgelegt; P= veraendert diese Namen nicht.

`pearl.compilerFamily` ist eine resource-bezogene Einstellung (powerpc oder
68k). Der produktive Validator verwendet mangels anderslautender Einstellung
powerpc als Projektvoreinstellung, nicht als universellen RTOS-UH-Default.
Die direkte semantische API akzeptiert `SemanticAnalysisOptions.compilerFamily`;
ohne Angabe wird kein Compilerprofil angenommen (isolierte Analysen/Tests).

`compilerConstants.ts` liefert genau den zur Familie passenden Namen.
Die Symbole sind unveraenderliche DataObjectSymbols mit synthetischem
SourceValue, ohne erfundene Deklarationsposition. Der bestehende
DeclarationIndex, namedConstantValues und Environment sind die einzigen
fachlichen Speicher. Die vorhandene DCL/FOR-Konfliktpruefung sieht auch den
uebergeordneten Scope. Weitere Konfliktregeln (insbesondere DEFINE und
andere Deklarationsarten) werden erst mit den entsprechenden Sprachregeln
abgesichert. Es gibt keine getrennte Makrotabelle oder Compilerkonstanten-
auflösung; der bestehende Worker-Transport bleibt verwendbar.

**Vorlaeufige Annahme:** Der Zahlenwert 1 und FIXED(15) sind fuer diese
Compilerkonstanten noch nicht empirisch bestaetigt. Die Existenz des Namens
und seine typisierte Repräsentation sind voneinander zu unterscheiden.
Gezielte Originalcompilerproben sollen Wert, Typ und Namenskonflikte klaeren.
Die konkrete Implementierung ist bis dahin keine Zusicherung dieser Werte.

Paket 08b verarbeitet weiterhin keine internen Direktiven. Die strikte
Phasentrennung des externen Preprozessors bleibt unveraendert.


### DEFINE-Syntax (Dev_0_5, Paket 08c.1)

`#DEFINE` ist eine compilerinterne Konstantenvereinbarung, keine textuelle
Makroersetzung und kein umgeschriebenes DCL. Sie erhält einen eigenen
`DefineDeclarationNode` mit Keyword, Name, optionalem Gleichheitszeichen,
Ausdruck und gegebenenfalls originalem Semikolon. Der Ausdruck ist ein
`CompilerConstantExpressionNode` (xcompconstexpression) mit einem normalen
`ConstantFixedExpressionNode` und optional einem Vergleichsoperator samt
rechtem FIXED-Ausdruck. Die vorhandenen Term-, Faktor-, TailParser- und
SourceValue-Strukturen bleiben unverändert. Nach RTOS-UH-Handbuch 5.2.1,
S. 287, sind +, - und * sowie auf oberster Ebene genau ein Vergleich >, ==
oder \= zulässig. Der Compiler-Ausdrucksparser verwendet die vorhandene
FIXED-Arithmetikgrammatik und prüft anschließend deren zusätzliche
Produktionen syntaktisch (kein //, REM, FIT oder TOFIXED); verschachtelte
Vergleiche, weitere Vergleichsoperatoren und Resttokens werden nicht
akzeptiert. Der Lexer erkennt \= als eigenes Operator-Token, ohne dessen
Bedeutung in anderen Produktionen zu verändern. Explizite Literalpräzision
(z. B. 20971520(31)) und die Form ohne Gleichheitszeichen bzw. Semikolon
sind durch den HTTP-Server-Quelltext motiviert. EOF ist auch im Editor ein
zulässiger Rahmenabschluss; ein direkt folgendes Direktiventoken ohne
Semikolon oder Zeilenende wird als fehlender Trenner diagnostiziert.

Die aus 08a.3 bekannte Rahmenbildung erfolgt in
`ParserBase.readCompilerDirective()`. `CompilerDirectiveParser.process()`
verarbeitet den Rahmen an den bisherigen expliziten Grammatikgrenzen.
`DefineDirectiveParser` erhält eine isolierte ArrayTokenStream-Instanz mit
nur den Argumenten und einem lokalen EOF an der Abschlussposition. Dieses
EOF bezeichnet ausschließlich das Ende der endlichen Argumentliste; es
verändert weder den Haupt-TokenStream noch dessen Barriere. Der Empfänger
`ParserCompilerDirectives.processDirective()` erhält den ursprünglichen
Rahmen und optional denselben gültigen DEFINE-Knoten, der in den AST
aufgenommen wurde. Fehlerhafte DEFINE-Rahmen werden weiterhin übergeben,
aber ohne einen Deklarationsknoten. Das Folge-Token wird vor der Übergabe
nicht angefordert. Es entsteht keine zweite Lexikalisierung der Argumente.

DEFINE-Knoten stehen in den normalen geordneten Kindlisten der umgebenden
Produktion, auch vor MODULE, nach PROC/TASK und innerhalb von Anweisungslisten.
Im ModuleNode ersetzt eine gemeinsame `headerChildren`-Liste die bisherige
Shell-Kommando-Liste als primären Speicher; `shellCommands` ist ein daraus
abgeleiteter lesender Zugriff. So bleibt die Reihenfolge von Shell-Kommandos
und DEFINE erhalten. Die AST-Klassen und das Generator-Schema des expliziten
Worker-Transports wurden ergänzt; die geänderte ModuleNode-Drahtrepräsentation
führt zu AST-Graph-Version 2. Der SourceValue-Lookup und ein einfacher
syntaktischer DocumentationProvider sind vorhanden.

08c.1 führt ausdrücklich **keine** Konstanten ein, weder früh noch im zweiten
Durchlauf. Die Einschränkungen der DEFINE-Platzierung, die tatsächliche
Zahlenwert- und Präzisionssemantik, die Symboleinführung und die zeitliche
Sichtbarkeit (insbesondere H03) folgen in 08c.2/08c.3. Es gibt noch keine
Bedingungsauswertung; interne IF-Zweige sind bis 08d nicht selektiert.

### 08c.2: Auswertung compilerinterner Konstantenausdrücke

`CompilerConstantExpressionEvaluator` ergänzt den vorhandenen
`ConstantFixedExpressionEvaluator` ausschließlich um die optionale oberste
Vergleichsebene (`>`, `==`, `\=`). Die Operanden werden mit dem normalen
Konstantenkontext und dessen Bindings ausgewertet. Das Resultat ist ein
`EvaluatedCompilerConstant` mit regulärem `FixedConstantValue` und `FixedType`;
Vergleiche liefern FIXED(15) mit 0 oder 1. Erfolgreiche Ausdrücke werden wie
bisher in `constantFixedValues` erfasst. Es gibt keine neue Wertetabelle und
keine Symboleinführung. Der Aufrufer liefert das aktuelle Environment sowie
den SourceValue des Direktiven-Schlüsselwortes für etwaige Diagnosen.
`SemanticAnalysisState.evaluateCompilerConstantExpression` ergänzt eine
allgemeine Diagnose nur, wenn der Evaluator keinen spezifischen Fehler
berichtet hat.

Die Typwahl folgt UH 5.2.1 (FIXED(15) oder FIXED(31) nach Zahlenwert),
mit den üblichen vorzeichenbehafteten Bereichen. Bis zur empirischen Klärung
von Überläufen wird mit exakter bigint-Arithmetik gerechnet und ein außerhalb
von FIXED(31) liegendes Endergebnis abgelehnt. Breite und Zwischenergebnisse
werden nicht separat begrenzt; ein Vergleich kann daher auch bei großen
Operanden ein kleines Ergebnis liefern. Dieses Verhalten ist eine explizite
vorläufige Modellentscheidung, keine verifizierte UH-Überlaufsemantik.
08c.2 stellt die Auswertung als API bereit, ruft sie aber noch nicht aus der
produktiven Direktivenverarbeitung auf. Symboleinführung und zeitlich korrekte
Wiederverwendung der Auswertung bleiben 08c.3 vorbehalten.
Der Evaluator arbeitet ausschließlich mit dem übergebenen Environment. Die
frühe Klassifikation mittels `EarlySemanticPass.lookupConstant` muss bei der
Integration in 08c.3 berücksichtigen, dass bereits indexierte, aber noch nicht
semantisch eingeführte Namen (z.B. gewöhnliche DCL-Variablen) nicht mit
unbekannten Namen verwechselt werden dürfen. Diese Aufgabe gehört nicht in
den arithmetischen Evaluator.

### 08c.3: DEFINE-Symbole und zeitliche Sichtbarkeit

Eine syntaktisch vollständige DEFINE-Vereinbarung ist eine abgeschlossene
Grammatikproduktion. `CompilerDirectiveParser` meldet denselben AST-Knoten
über `ParserSemanticEvents.processNode` unmittelbar nach seiner Aufnahme in
die umgebende Kindliste, vor `ParserCompilerDirectives.processDirective` und
vor der Beschaffung des Folge-Tokens. Der Direktivenempfänger muss DEFINE
nicht nochmals auswerten. Der Validator benutzt bereits den EarlySemanticPass;
ein gesonderter semantischer Präprozessor oder eine zweite Konstantentabelle
sind nicht erforderlich.

Der `DeclarationIndexer` übergibt die Vereinbarung an den vorhandenen
`DeclarationAnalyzer`. Dieser prüft bereits belegte Namen im eigenen und
in den zum Vereinbarungszeitpunkt relevanten äußeren Scopes. Bekannte
SPC-/Label-Reservierungen verhindern konservativ die Verdrängung eines
bereits aufgetretenen Namens; sie werden dadurch nicht zu regulären Symbolen.
Die gemeinsame Reservierungsoperation wird auch bei alleiniger AST-Analyse
verwendet. `IndexedDeclaration.defineDeclaration` ist ein Verweis auf die
Syntax, kein weiterer Typ- oder Wertspeicher.

Nach erfolgreicher Auswertung der Operanden entsteht ein reguläres,
zuweisungsgeschütztes DataObjectSymbol mit FIXED-Typ und der Original-SourceValue
als Definition. Der Analyzer bindet es, registriert den Wert in
`namedConstantValues` und die wirksame Initialisierung in `initialValues`
(ohne ein syntaktisches INIT-Attribut zu erfinden) und führt es in das
aktuelle Environment ein. DEFINE vor MODULE verwendet den TranslationUnit-Scope.
Die gewöhnlichen DCL-Reihenfolgeregeln werden nicht auf DEFINE übertragen.

Wie bei früh analysiertem DCL und TYPE wird die Einführung in
`earlyDeclarations` aufgezeichnet und im zweiten Durchlauf mit derselben
Symbolinstanz an derselben AST-Position wiederholt. Auch ein fehlgeschlagenes
DEFINE wird als abgeschlossene Operation (ohne Symboleinführung) erfasst.
Ein nicht auswertbarer, bereits indexierter Operand wird nicht durch einen
äußeren Wert oder eine künstliche Zahl ersetzt: bekannte Nichtkonstanten
werden als solche diagnostiziert, noch nicht verfügbare Konstantenkandidaten
mit `CompilerConstantUnavailable`. Es findet keine nachträgliche Auswertung
statt; die noch unvollständige frühe Deklarationssemantik darf keine späteren
Direktivenentscheidungen rückwirkend verändern. Bindings für solche vorzeitig
abgebrochenen Auswertungen sind noch nicht vollständig.

H03 belegt, dass eine spätere äußere DEFINE-Vereinbarung eine früher gültige
lokale DCL-Vereinbarung nicht rückwirkend ungültig macht. Die gemeinsame
DCL-/FOR-Konfliktprüfung ignoriert deshalb spätere äußere DEFINE-Einträge;
frühere äußere DEFINE-Einträge bleiben Konflikte. Der Vergleich benutzt
lexikalische Positionen im gemeinsamen Compilerquelltext, nicht die physischen
Positionen von Makro-/Include-Ursprüngen. Für synthetische Namen ohne Position
bleibt die konservative Konfliktprüfung erhalten. Für interne Includes ist
bei 08e ein gemeinsamer, stabiler lexikalischer Ordnungsraum sicherzustellen.
Die übrigen DCL-/FOR-Regeln bleiben unverändert. Spezielle Konfliktregeln
für SPC, Sprungmarken, weitere DEFINE-Platzierungen und die Behandlung einer
späteren Neudefinition nach einem fehlerhaften DEFINE sind noch nicht
vollständig empirisch gesichert. Die fehlerhafte Vereinbarung belegt in diesem
Zwischenstand ihren erfolgreich indexierten Namen, ohne eine Konstante zu
erzeugen. Die provisorischen Compilerfamilienwerte und die Überlaufannahmen
von 08b/08c.2 bleiben unverändert.

Der AST-only-Einstieg des SemanticAnalyzer wertet DEFINE-Knoten, die nicht
bereits früh verarbeitet wurden, an ihrer regulären AST-Position aus. Nur der
parsergesteuerte Ablauf ist für die spätere Auswahl von IF-Zweigen geeignet.
Interne IF-Direktiven werden noch nicht ausgewertet; Nutzung und Diagnosen
innerhalb später inaktiver Zweige sind bis 08d nur Zwischenstandsverhalten.

### 08d.1: Syntax und Auswertung interner Bedingungen

UH 5.2.3 verwendet `#IF xcompconstexpression`, `#IFDEF identifier`
und `#IFUDEF identifier`. Der `CompilerConditionParser` verarbeitet einen
bereits abgegrenzten `CompilerDirectiveSyntax`-Rahmen. Die gemeinsame
`createCompilerDirectiveArgumentContext`-Operation wird auch vom DEFINE-Parser
benutzt; der lokale EOF beendet nur die Argumentliste. Keine erneute
Lexikalisierung und kein Zugriff auf den Haupt-TokenStream. Semikolon und
Zeilenende (auch in HTTPSERV.P belegt) sowie EOF sind akzeptierte Abschlüsse;
eine unmittelbar anschließende Direktive ohne Trennzeichen ist ein Syntaxfehler.
Die Existenzvarianten erwarten genau einen Bezeichner. Die IF-Variante verwendet
unverändert den `CompilerConstantExpressionParser` aus 08c.1.

Die `CompilerConditionSyntax` ist eine separate Direktiven-Syntax, kein
Deklarations- oder Anweisungsknoten im wirksamen PEARL-AST. Nur ihr IF-Ausdruck
verwendet die vorhandenen Ausdrucksknoten. Der spätere bedingte Block soll
Bedingungssyntax, Direktivenrahmen und Auswertung aufnehmen; LSP-Indexierung,
Quelltext-Lookup und die Übertragung dieser Blockinformationen folgen später.
Der vorhandene semantische Graphtransport kann bereits Ausdruckswerte und
Bindings auch für solche separaten Ausdrücke transportieren; der AST-Root
wird dadurch nicht erweitert. Die gewöhnliche AST-basierte Referenz- und
Verwendungsanalyse erfasst diese Direktivenverwendungen noch nicht vollständig.

`CompilerConditionEvaluator` arbeitet ausschließlich mit dem aktuellen
`EarlySemanticPass`. IF verwendet `evaluateCompilerConditionExpression`;
diese Operation nutzt dieselbe Bereitschaftsprüfung wie DEFINE (ohne eine
neu eingeführte eigene Deklaration auszuschließen) und anschließend den
vorhandenen `CompilerConstantExpressionEvaluator`. Jeder darstellbare
Ganzzahlwert ungleich 0, auch ein negativer, bedeutet wahr. Die bestehenden
vorläufigen Überlaufregeln bleiben unverändert. IFDEF/IFUDEF fragen die
Klassifikation `lookupConstant` ab, nicht den FIXED-Evaluator und nicht nur
die Belegung eines Namens: alle nach den bisherigen UH-Proben anerkannten
benannten Konstanten zählen, auch BIT, CHAR(1), CLOCK und DURATION sowie
Konstanten mit Wert 0. Unbekannte Namen und bekannte Nichtkonstanten sind
bei Existenztests reguläre negative Ergebnisse, keine Fehler. IFUDEF negiert
nur ein bestimmtes Existenzresultat. Noch nicht auswertbare Konstantenkandidaten
(`deferred`) erzeugen für beide Existenzvarianten `CompilerConstantUnavailable`.
Erfolgreich gefundene Konstanten werden an den originalen SourceValue gebunden.
Es gibt keinen eigenen Konstanten- oder Namensspeicher.

Der Resulttyp `CompilerConditionResult` unterscheidet `evaluated` (active true
oder false) von `error` (active true als konservative, deterministische
Editor-Recovery). Ein Fehler ist ausdrücklich keine erfolgreich ausgewertete
Bedingung und wird nicht in einen künstlichen Zahlenwert umgewandelt. Syntaxfehler
werden vom Direktivenparser diagnostiziert; semantische Fehler von der frühen
Semantik. Keine spätere Neuauswertung der Bedingung im zweiten Durchlauf.

08d.1 stellt Parser und Evaluator als getrennte Komponenten bereit. Der
Integrationstest verwendet den bereits vorhandenen ParserCompilerDirectives-
Empfänger; die produktive Validator-Pipeline bleibt noch unverändert. Aufruf
und Speicherung des Resultats durch den späteren internen Präprozessor,
ELSE/FIN und Verschachtelung folgen in 08d.2. Erst 08d.3 steuert die weitere
Tokenbeschaffung und überspringt inaktive Bereiche. Der Evaluator darf künftig
nicht für Bedingungen in bereits inaktiven äußeren Zweigen aufgerufen werden.

### 08d.2: Interner ConditionalStack und Direktivenstruktur

Der `ConditionalStack` ist bereits unabhängig von Makros und Syntax. Seine
allgemeine Operation `enterIf(condition)` übernimmt einen bereits ermittelten
Wahrheitswert; `enterIfdef` und `enterIfndef` delegieren unverändert an diese
Operation. Externer und interner Präprozessor besitzen getrennte Instanzen.
Die externen `PreprocessorConditionalBlock`-Klassen bleiben makrospezifisch
und werden nicht für compilerinterne Bedingungen umgedeutet.

Der neue `InternalPreprocessor` implementiert `ParserCompilerDirectives`.
Er verwaltet die bedingte Compilation einer Übersetzungseinheit unabhängig
von den grammatischen Scopes. Er verwendet den vorhandenen
`CompilerConditionParser` und `CompilerConditionEvaluator` nur dann, wenn
der umgebende Zweig aktiv ist. Andernfalls wird nur eine strukturelle
Verschachtelungsebene eröffnet; das Ergebnis ist `skipped`, nicht `evaluated`
oder `error`. Auch bei ELSE kann ein inaktiver äußerer Zweig nicht aktiviert
werden. Syntax und Semantik einer übersprungenen Bedingung werden nicht
ausgewertet. Das schließt die Lexikalisierung ihrer Argumente in diesem
Zwischenstand noch nicht aus.

`CompilerConditionalBlock` enthält die ursprünglichen Direktivenrahmen
(IF/IFDEF/IFUDEF, optional ELSE und FIN), die Grammatikposition der Eröffnung,
die gegebenenfalls geparste Bedingung, deren Ergebnis und die Aktivität des
äußeren Zweigs zum Zeitpunkt der Eröffnung. Die SourceValues und Token-
Locations bleiben erhalten. `result.active` bezeichnet die Auswahl des
Erstzweigs; die effektive Aktivität setzt zusätzlich `parentActive` voraus.
Die abgeschlossenen Blöcke stehen in Abschlussreihenfolge zur Verfügung;
sie sind keine Kinder des regulären AST. Der Empfänger verwendet keine
zusätzliche Konstantentabelle. Die Transport-/Lookup-/Folding-Anbindung
für die Blockstruktur folgt mit der LSP-Integration.

ELSE schaltet höchstens einmal um; ein zweites ELSE oder eine nicht
zugeordnete ELSE-/FIN-Direktive wird diagnostiziert, ohne den Stack zu
verändern. Ein FIN schließt genau eine Ebene. Bei erreichbaren Blöcken
werden unerwartete ELSE-/FIN-Argumente und ein fehlender Trenner vor der
nächsten Direktive diagnostiziert; die strukturelle Umschaltung bzw. der
Abschluss wird trotzdem durchgeführt. Kommentare sind keine Argumente.
Diese Behandlung fehlerhafter Direktiven ist eine deterministische
Editor-Recovery, keine empirisch gesicherte UH-Fehlerbehandlung.
`finish()` schließt am Ende der Übersetzungseinheit verbliebene Ebenen
von innen nach außen mit einer Diagnose je fehlendem FIN, ohne eine
FIN-Position zu erfinden. Grammatische Scope-Wechsel schließen keine
Conditional-Blöcke. Spezielle Grenzen interner INCLUDEs werden erst in 08e
festgelegt.

08d.2 stellt den Empfänger und seine Zustandsübergänge bereit und testet
ihn über die vorhandene Parser-Schnittstelle, bindet ihn aber noch nicht
in den Validator ein. `isActive()` ist die Zustandsabfrage für die folgende
Quelltextsteuerung. Insbesondere wäre es zu spät, ein inaktives DEFINE erst
in `processDirective` zu unterdrücken: der Parser hat dessen Syntax und
semantisches Ereignis bereits verarbeitet. 08d.3 muss daher inaktive
Quelltextabschnitte vor regulärer Grammatik- und Semantikverarbeitung
abfangen und lediglich strukturelle Direktiven an den Empfänger übergeben.
Lexer-Diagnosen und Kommentare in solchen Abschnitten, die genaue
Zeilenanfangsregel für Direktiven und der Überspringmodus sind weiterhin
Aufgaben der Quelltextsteuerung. Die vollständige externe Phase bleibt
unverändert und unabhängig von internen Entscheidungen.

### 08d.3: Bedarfsgesteuerte Auswahl aktiver Compilerzweige

Der produktive Validator erzeugt den `InternalPreprocessor` mit demselben
`EarlySemanticPass`, den er dem Parser übergibt. `LexerTokenStream` erhält
eine optionale, rein lesende Aktivitätsabfrage (`isActive()`). Bei jedem
neuen Token wählt er zwischen `Lexer.nextToken()` und
`Lexer.nextInactiveToken()`. Bereits erzeugte Tokens behalten ihre Identität;
`next()` konsumiert weiterhin ohne Vorab-Beschaffung des Nachfolgers.
Der Lexer kennt weder den ConditionalStack noch Symbole oder Semantik.
Nur der Parser dispatcht Direktiven an expliziten Grammatikgrenzen. Der
Lookahead darf auch im inaktiven Modus bis zum nächsten strukturellen
Direktiventoken, niemals darüber hinaus lesen. Der begrenzte Direktivenrahmen
wird vollständig konsumiert, bevor der Empfänger die Aktivität ändert.

Der inaktive Modus arbeitet auf dem unveränderten Compilerquelltext, ohne
normale PEARL-Tokens oder Lexerdiagnosen zu erzeugen. Er sucht ausschließlich
`#IF`, `#IFDEF`, `#IFUDEF`, `#ELSE` und `#FIN` am Zeilenanfang (optionale
Einrückung aus Leerzeichen/Tabulatoren). Andere Direktiven, insbesondere
DEFINE und INCLUDE, sind in diesem Modus gewöhnlicher übersprungener Text.
Ein erkanntes strukturelles Schlüsselwort ist weiterhin ein echtes
`CompilerDirective`-Token. Die Argumente werden als opake
`InactiveDirectiveText`-Tokens (bzw. einzeilige Kommentare) übergeben;
Semikolon, Zeilenende und EOF begrenzen den Rahmen. Die inneren Bedingungen
werden nicht geparst und nicht ausgewertet. Für ELSE/FIN bleibt die
strukturelle Fehlerbehandlung erhalten. Auf einer wieder aktiven Zeile
wird unmittelbar hinter dem verbrauchten Abschluss weitergelesen; ein
Semikolon kann daher vor normalem PEARL-Text auf derselben Zeile stehen.
Der nächste Token wird ausschließlich unter der aktualisierten Aktivität
beschafft. Echte EOF-Recovery erfolgt über `InternalPreprocessor.finish()`
nach dem Parsen der gesamten Übersetzungseinheit.

Der zeilenorientierte Scan ist bezüglich Kommentar-/Literalgrenzen eine
vorläufige Modellentscheidung: auch nach einem nicht geschlossenen
Blockkommentar im inaktiven Text bleiben strukturelle Direktiven auf
folgenden Zeilen erreichbar. Eine direktivenähnliche Zeile in einem
mehrzeiligen Blockkommentar wird derzeit ebenfalls erkannt. Die empirische
Bestätigung dieses Verhaltens durch J00–J03 sowie die Diagnosetrennung folgen
in V0.5.1 Paket 05 (siehe unten). Die vollständige Direktivenpositionsprüfung
im aktiven Code ist nicht Teil dieses Pakets. Inaktive Kommentare werden nicht
in die Compilerkommentarsammlung aufgenommen; Source-Spans bleiben unverändert.
Die erste Lexikalisierung und externe Präprozessorphase bleiben vollständig
und unabhängig. Im Stand 08d.3 werden ihre Diagnosen noch nicht getrennt;
bei syntaktisch ungültigem inaktivem Text können daher noch Diagnosen der ersten Phase
auftreten. V0.5.1 Paket 05 ersetzt diesen Zwischenstand durch eine saubere
Trennung von externen Tool-Diagnosen und vorläufigen PEARL-Lexerdiagnosen.

Der reguläre AST enthält nur die aktiven Deklarationen und Anweisungen,
weshalb auch der zweite semantische Durchlauf keine inaktiven Symbole
aufbauen kann. Der Validator schließt die internen Conditional-Blöcke ab;
ihre Übernahme in Analysis und den Worker-Transport sowie LSP-Regionen,
Hover, Folding und vollständige Referenz-/Verwendungsanalyse der
Bedingungsoperanden bleiben Aufgaben der späteren LSP-Integration.
Zu diesem Stand (08d3) waren die produktive Einbindung interner INCLUDEs
(siehe 08e) und schaltbare Kommentare (siehe 09) noch offen.

### OPERATOR declarations (Dev_0_5, package 08e.6e)

PEARL90 report 6.2 defines OPERATOR with one or two named operands, a
RETURNS type, and a procedure body. RTOS-UH's HTTP server uses repeated
symbolic overloads with INV/IDENT formal parameters. The PROBLEM parser now
recognizes this production and commits a distinct `OperatorDeclarationNode`.
It preserves the keyword, operator spelling, formal parameter groups, result
and END SourceValues, AST children, lookup and folding. A malformed header is
handled by bounded grammar recovery, not a search for the first END token.

The `FormalParameterListParser` tail operation is shared with PROC. Both use
`BodyParser`, not a duplicate implementation of statements or declarations.
The existing formal parameter grammar and type resolver (including INV and
IDENT) are reused. The first implementation accepts the symbolic names listed
in PEARL90 6.2 and ordinary identifier names. Custom precedence declarations,
new operator names in expressions, full operator-specific restrictions and
RTOS-UH dialect variants have not yet been implemented or verified.

`ScopeKind.Operator` is a distinct executable scope. Early semantic events
open it before the body, index/introduce formal parameters using the same
mechanism as PROC, and associate the final node on exit. The AST-only semantic
entry point indexes it equivalently. Labels belong to the operator's executable
scope, and local constants do not escape it. Both PROC and OPERATOR resolve
formal parameter types in the enclosing environment and use the same callable
body analysis (including RETURN). No artificial ProcedureSymbol, ordinary name
binding or overload entry is introduced for the operator name. Multiple
OPERATOR declarations of the same spelling therefore have separate scopes;
signature uniqueness and overload resolution remain future semantic work.
Expression analysis still uses the existing built-in rules and can report
operand-type errors for legitimate overloaded uses. Module declaration-order
validation retains its existing PROC/TASK rule; operator-specific placement
restrictions remain unverified (the language report example allows a DCL after
an operator).

The explicit AST graph transport schema is regenerated (version 3). The
semantic graph does not require an additional symbol kind. This change is
independent of internal INCLUDE syntax; integration tests cover a declaration
inside an internal include followed by a shell procedure with +G. The shell
validator and compiler-control analyzer are unchanged: they can now see the
actual following PROC nodes rather than reporting consequences of the earlier
unsupported PROBLEM production recovery.


### String builtin index precision (Dev_0_5, package 08e.6f)

The virtual signatures in `builtinCatalog.ts` describe actual PEARL90
argument acceptance, not the historical PEARL80 ENTRY declarations in
RTOS-UH 5.7.17. The successful HTTP server listing confirms FIXED(31)
indices in MID (ValueLen), INSTR (EndPos) and KON (ValueLen - Len1) in
SEARCHUTIL.INC. The model accepts FIXED(15) and FIXED(31) independently at
every index position; not all combinations have been directly verified.
The same `fixedEither` pattern is used provisionally for INSER and CMPW;
these functions still require direct original-compiler verification with
FIXED(31). Result types, parameter names, arities, implicit reference value
access, and all other builtin signatures are unchanged. The change is local
to the catalog; it does not relax ordinary procedure parameter checking.


### NIL as DATION IDENT actual parameter (Dev_0_5, package 08e.6g)

The RTOS-UH HTTP server listing (NET_TLS_HANDSHAKE declaration and call at
HTTPSERV.P line 2960, zero compiler errors) confirms NIL as an actual
argument for DATION OUT ALPHIC IDENT. The shared procedure actual parameter
validator resolves the formal type before applying the general IDENT object
requirement. A direct NIL expression (including parentheses) is accepted
when the resolved formal type is DATION and the formal is by identification.
V0.5.1 package 04: M12-M15 confirm additional OUT/INOUT ALPHIC and IN BASIC
ENTRY/PROC cases. Remaining directions/classes are still generalized.
NIL denotes an absent actual parameter, not a new semantic type, object,
or implicit DATION conversion. No change is made to general reference
compatibility, object classification, builtin IDENT validation or DATION
I/O rules. Ordinary non-REF IDENT NIL is handled separately by V0.5.1
package 04. Non-NIL DATION actual arguments still
undergo the existing object, protection and type checks. The exception says
nothing about runtime safety when a callee accesses an absent DATION.


### Labels immediately before END (Dev_0_5, package 08e.6h)

PEARL90 report 7.2 shows a label directly before a task END; the successful
RTOS-UH HTTP server listing also contains NEXTROUND: END (repetition).
`LabeledStatementParser` accepts END in the same manner as the existing
ALT/OUT boundary labels: the label remains a `LabeledStatementNode` with
no subordinate statement, and the enclosing parser consumes the original
END and any structural end identifier. Multiple labels and trivia preserve
this behavior. No synthetic empty statement or additional scope is created.
Existing label reservation, indexing, lookup, GOTO resolution and scope
restrictions apply unchanged. V0.5.1: original PowerPC 16.7-M probes M18-M22
confirm labels before PROC/BLOCK END, IF FIN/ELSE and CASE FIN; FIN and ELSE
are now accepted by the same mechanism. MODEND and EOF retain missing-statement
recovery. This correction is independent of the internal preprocessor.


### Semantic data object values in hover (Dev_0_5, package 08e.6i)

`appendSemanticSymbolDocumentation` owns data object value documentation,
not the AST-specific identifier declaration provider. The common formatter
uses the bound symbol and existing `SemanticContext` maps: a registered
named constant takes precedence over INIT, and SEMA PRESET is appended
independently. Existing formatting of scalars, repeated array initializers,
reference initializers and PRESET values remains unchanged. INIT and PRESET
are declaration metadata, not inferred runtime values or selected element
values. Missing values are not fabricated. Constant-expression providers
continue to document the evaluated expression separately. The DEFINE name
provider delegates to the same symbol documentation when bound; keyword
hover and parser-only fallback remain unchanged. No semantic computation,
new AST fields, or transport changes are required.


### CASE overlap severity and related locations (Dev_0_5, package 08e.6j)

The RTOS-UH HTTP server listing accepts equal named FIXED constants in the
same ALT list (HV_10 and HV_10_CLOSE). The CASE-local interval index retains
its existing bounds and adds the identity of the CaseAlternativeNode.
Redundant coverage inside an alternative produces RedundantCaseSelection
(warning); competing alternatives retain OverlappingCaseAlternative.
One diagnostic per later bound is emitted, preferring a competing alternative
if both kinds of overlap exist. Earlier overlapping intervals are still stored.
V0.5.1: PowerPC 16.7-M probes M23-M28 compile without errors, including
competing alternatives and partial FIXED/CHAR(1) range overlaps. Both codes
therefore have warning severity; competing alternatives still take precedence
when both apply. No runtime branch-selection precedence is inferred from
compilation alone.
The earlier bound is retained as a related location. Problem gains optional
relatedLocations, preserved by include-provenance copies and AnalysisResult
transport (version 2). The Validator forwards the two CASE diagnostic codes
and their related locations; other diagnostic publication policies are unchanged.
The LSP mapper resolves each related location through the Source chain and
uses its own registered document for the range. No AST or semantic graph
schema changes are required.

### 08e.6k – Symbolreferenzen aus internen Compilerbedingungen

Der wirksame PEARL-AST bleibt von den internen bedingten Direktiven getrennt.
`runCompilerFirstPass()` reicht die tatsächlich geparsten Bedingungen der
abgeschlossenen (auch bei EOF wiederhergestellten) Blöcke in lexikalischer
Reihenfolge an den `SymbolReferenceCollector` weiter. Nicht ausgewertete
Bedingungen in inaktiven äußeren Zweigen besitzen keine Bedingungssyntax und
werden nicht gesammelt. Der Collector bleibt syntaktisch und bindungsfrei:
IF-Ausdrücke benutzen dieselbe Traversierung der Konstantenausdrucksknoten
wie INIT/DEFINE; IFDEF/IFUDEF liefern eine `CompilerConstantExistence`-Referenz
auf den ursprünglichen SourceValue, ausdrücklich ohne künstlichen AST-Knoten.
Der Resolver verwendet ausschließlich die schon während der frühen Semantik
entstandene Bindung. Ein negativer Existenztest bindet insbesondere weder eine
Nichtkonstante noch eine später deklarierte Konstante; eine ungebundene
Referenz allein ist keine Diagnose. Erfolgreich gebundene Existenztests
zählten zunächst wie IF-Operanden als Lesezugriffe. Seit der
Symbolverwendungsanalyse (Paket 06) werden sie als Existence bzw.
CompilerConstantValue klassifiziert und sind keine Laufzeit-Lesezugriffe.

Die gewöhnlichen Referenz-, Occurrence- und Usage-Indizes übernehmen diese
Verwendungen, einschließlich der semantischen Hervorhebungen und der
kontextübergreifenden Unused-Nachweise. Es gibt keine Sonderunterdrückung für
DEFINE und keine erneute Namensauflösung. Die tatsächliche Syntax- und
Bindungsidentität bleibt auch bei wiederholt eingebundenen Dateien erhalten.
Der semantische Graphtransport (Version 2) erlaubt eine fehlende Knoten-ID
nur für Existenztest-Referenzen; IF-Ausdrucksknoten werden als separate
Graphknoten transportiert, nicht als Kinder des wirksamen AST. Der vollständige
Direktivenblocktransport, Hover und die Positionssuche ausgehend von einer
Direktive bleiben Teil der späteren LSP-Integration.

### 09 – Schaltbare Kommentare (RTOS-UH 5.2.4)

Die externe Phase behandelt `!:Name` weiterhin als normalen opaken
Zeilenkommentar. Sie ändert weder den Namen noch den nachfolgenden Text
und führt darin keine externe Makroexpansion durch. Erst der Compilerlexer
liefert ein `SwitchedCommentPrefix`-Token für `!:` unmittelbar gefolgt von
einem Bezeichner. Der Rest der physischen Zeile bleibt ungelesen. Die
Lookahead-Barriere umfasst jetzt auch dieses Präfixtoken. Ohne explizite
Freigabe überspringt der Lexer den Zeilenrest opak, auch bei EOF-Recovery;
mit Freigabe wird derselbe unveränderte Quelltext ab Präfixende regulär
lexikalisiert. Normale Kommentare, Literale und die inaktiven Compilerzweige
bleiben davon unberührt. Es gibt keine Textumschreibung oder erneute externe
Präprozessorphase.

Die erste Integration dispatcht das Präfix an den vorhandenen expliziten
Grammatikgrenzen der internen Compilersteuerung, nach dem semantischen
Commit der vorhergehenden Produktion und vor dem Lexen des Zeilenrests.
Der Parser entscheidet nicht über Konstantenwerte. Der InternalPreprocessor
benutzt den SwitchedCommentEvaluator mit EarlySemanticPass.lookupConstant.
Die Aktivierung ist keine IF-Stack-Operation und erzeugt keinen Scope.
Der Parser besitzt kein Recht, den Schalter spekulativ aufzulösen. Die
Fortsetzung laufender Grammatikproduktionen ist in V0.5.1 Paket 06
anhand der Compilerproben N04–N06 ergänzt (siehe unten). `!+Name` und
`!-Name` bleiben normale Kommentare in der Eingabe; N03 bestätigt, dass
die beiden Listing-Markierungen keine aktivierenden Eingabeformen sind.

Das Handbuch sucht nur benannte 16-Bit-Konstanten und aktiviert bei positivem
Wert. E06 und F09 (PowerPC-16.7-M) bestätigen FIXED(15) > 0, deaktivierte
Null/Negativwerte, unbekannte Namen und FIXED(31), sowie CHAR(1) 'A' aktiv
und BIT(1) '1'B1 inaktiv. Die Auswertung des 16-Bit-Speicherwortes ist
isoliert: vorläufig werden BIT(1..16) linksbündig und CHAR(1) als oberes
Byte (Zeichenwerte 0..255) interpretiert, jeweils signed. Andere Typen
werden nicht als Schalter ausgewertet. Das ist keine allgemeine Änderung
an Konstantenwerten, Typen oder #IF-Semantik; weitere BIT-/CHAR-Grenzfälle
müssen am Originalcompiler geprüft werden. Unbekannte bzw. ungeeignete
Namen bleiben ohne Fehler inaktiv; bei nicht früh auflösbaren potentiellen
Konstanten wird die vorhandene Deferred-Diagnose verwendet (Recovery inaktiv).

SwitchedCommentSyntax bewahrt Präfix, exakten Namens-SourceValue und
lexikalischen Zeilenrest; SwitchedComment verknüpft damit Position und
Auswertungsergebnis. Nur erreichte Schalter werden erfasst. Der effektive
AST enthält ausschließlich den aktiven Nutztext; die Metadaten bleiben
vorerst im ersten Compilerpass (vollständige Übernahme in Analysis und
LSP-Darstellung in Paket 10). Eine geeignete benannte Konstante wird auch
bei negativem Ergebnis gebunden und als CompilerCommentSwitch-Referenz
ohne künstlichen AST-Knoten gesammelt. Die bestehende Referenz-/Usage-
Infrastruktur behandelt sie als Lesezugriff. Der semantische Graphtransport
(Version 3) unterstützt diese zusätzliche knotenlose Referenzart. Die
Snapshot-Analyse benutzt denselben ersten Pass, einschließlich bedingter
interner INCLUDEs. Keine nachträgliche Auswertung in der zweiten Semantik.
Ein ausgelassener FIXED-Präzisionsparameter entspricht wie in der übrigen
Semantik FIXED(15). Die Aktivierung eines Kommentars ändert keine
Positionsanforderungen anderer Direktiven. N08 und N09 bestätigen, dass
`#DEFINE` und `#INCLUDE` hinter einem aktiven Schaltpräfix zu Syntaxfehlern
führen; die Behandlung ist in V0.5.1 Paket 06 vereinheitlicht (siehe unten).

### 10a – Erfassung inaktiver Compilerbereiche

Die Quelle der Inaktivitätsinformation ist der tatsächlich ausgeführte
Überspringmodus, nicht eine nachträgliche Auswertung der Bedingungen oder
Suche nach Direktiven im Editor. `Lexer.nextInactiveToken()` hält die
übersprungenen Compiler-Locations bis zum nächsten strukturellen Direktiven-
Token bzw. bis EOF fest. Die bereits vorhandene `retainLocation`-Infrastruktur
schützt auch diese Locations im gelesenen Präfix vor INCLUDE-Einfügungen.
Argumente und Abschlüsse struktureller Direktiven bleiben außerhalb dieser
Bereiche, auch bei inneren, nicht ausgewerteten Bedingungen. Ein inaktiver
Textrest hinter einem Semikolon wird erfasst, ebenso ein inaktiver Rest bei
fehlendem FIN. Die bestehende lexikalische Recovery und Direktivenauswertung
werden nicht verändert. Lookahead erzeugt keine doppelten Bereiche.

`CompilerInactiveRegionCollector` verwendet diese Locations und die
vorhandenen `SwitchedComment`-Ergebnisse. Bei einem tatsächlich ausgewerteten,
deaktivierten Schalter ist nur dessen Payload inaktiv, nicht das Präfix oder
der Schaltername. Nicht erreichte Schalter in einem inaktiven IF-Zweig werden
bereits als Teil des übersprungenen bedingten Textes erfasst. Eine nicht an
Grammatikgrenzen ausgewertete Schalter-Recovery wird nicht nachträglich als
reguläre Schalterauswertung dargestellt. Leere/Whitespace-only-Bereiche
werden nicht an die nachgelagerte Darstellung weitergegeben.

Die physische Projektion geschieht erst nach Abschluss des ersten Passes,
nach `CompilerSource.seal()` und mit finalen Include-Vorkommen. Der Collector
nutzt `originalSourceFragments` und erhält pro direktem Teilstück sowohl die
physische Location als auch die dazugehörige lexikalische Location. Er
erfindet keine zusammenhängenden Bereiche über externe Direktivenlücken oder
Dateigrenzen hinweg. Die exakte physische Source-Identität und die
`expandedSpan` des Include-Vorkommens bestimmen die `includeOccurrenceId`;
mehrdeutige bzw. nicht zuordenbare Include-Teilstücke werden nicht als
kontextfreie Hinweise publizierbar gemacht. Generierte Makrofragmente und
künstliche INCLUDE-Zeilentrenner werden vorläufig nicht physisch markiert:
ein Makroaufruf kann zugleich aktiven und inaktiven Text erzeugen. Eine
sichere Projektion solcher Anker gehört zur phasenübergreifenden Integration
(10f). Der lexikalische Überspringmodus erfasst den erzeugten Text dennoch.

`InactiveSourceRegion` liegt als gemeinsamer, phasenunabhängiger Resulttyp
in `preproc/inactiveSourceRegion.ts`; der bisherige Export bleibt kompatibel.
`CompilerInactiveRegion` erweitert diesen Vertrag um `kind`
(conditional / switched-comment) und `lexicalLocation`.
Die externen Regionen bleiben unverändert und werden noch nicht vereinigt.
`runCompilerFirstPass()` liefert `compilerInactiveRegions` als separates,
LSP-unabhängiges Ergebnis. Die Übernahme in `Analysis`, die explizite
Graphtransport-Erweiterung und die Veröffentlichung als vorkommensgebundene
Unnecessary-Hinweise erfolgen gemeinsam in 10b. Insbesondere wird kein Feld
in Analysis ergänzt, das beim Worker-Transport verloren gehen würde.

### 10b – Transport und Veröffentlichung inaktiver Compilerbereiche

`Analysis.compilerInactiveRegions` übernimmt die vom ersten Compilerpass
bereits physisch projizierten Regionen als unveränderte Compiler-Metadaten.
`AnalysisResultTransport` (Version 3) kodiert `kind`, physische `location`,
`lexicalLocation` und optionale `includeOccurrenceId` über den gemeinsamen
SourceGraph. Beide Source-Identitäten bleiben erhalten; unbekannte Felder
werden wie bisher an der Kodierungsgrenze abgelehnt. Leere Listen sind auch
bei manuellen Analysen der Standard. Fehlende Listen oder unbekannte Arten
werden beim Dekodieren abgelehnt.

Der `Validator` verwendet für externe und interne Regionen denselben
Hint-Erzeuger (`ProblemTag.Unnecessary`, Severity.Hint), mit getrennter
Meldung (Präprozessor / Compiler). Der Collector bestimmt die Herkunft;
bei der Hint-Erzeugung wird sie nicht erneut aus der URI abgeleitet.
Die bestehende DiagnosticMapper-/DiagnosticPublicationManager-Infrastruktur
übernimmt unverändert Mapping, kontextbezogene Veröffentlichung und
Entfernung veralteter Hinweise. Insbesondere gibt es keine Abdunkelung
mehrdeutiger Include-Dateien in der projektweiten Übersicht, während bei
Auswahl eines konkreten Vorkommens genau dessen inaktive Regionen sichtbar
sind. Normale Fehler, Warnungen und die Verwendungsanalyse werden nicht
verändert. Die zwei Phasen werden nicht durch eine gemeinsame Range-Union
zusammengeführt; die konservative Behandlung generierter Makroanker aus 10a
bleibt bis 10f bestehen. Folding und Hover folgen separat.


### 10c – Physisches Folding interner Compilerbedingungen

`PhysicalPreprocessorFoldingCollector` verarbeitet die beiden bereits im
physischen Lexer unterschiedenen TokenKinds `PreprocessorDirective` und
`CompilerDirective` in einem Durchlauf, jedoch mit getrennten Stacks. Die
internen Oeffner IF/IFDEF/IFUDEF, ELSE und FIN verwenden dieselbe Logik und
`createExclusiveFoldingRegion` wie ifdef/ifndef, else und endif. Ein ELSE
oder FIN der einen Phase kann keinen Block der anderen Phase abschliessen.
Beide Zweige werden unabhaengig von ihrer Aktivitaet gefaltet. Geschlossene
innere Bloecke bleiben auch bei einem nicht abgeschlossenen aeusseren Block
faltbar. Ein fehlender Abschluss erzeugt keine kuenstliche Region bis EOF.

Die physische Struktur ist ebenso wie bisher ohne AnalysisResult und ohne
gewaehltes Include-Vorkommen verfuegbar. AST-Folding bleibt dagegen exakt
an die Source-Identitaet des gewaehlten Vorkommens gebunden. Es werden
keine neuen Folding-LSP-Typen und keine Transportfelder eingefuehrt. Die
bestehende Mapping-/Deduplizierungslogik wird unveraendert verwendet.

Die physische Sicht ist keine Rekonstruktion des effektiven Compilerinputs:
Makroerzeugte Direktiven, ueber Dateigrenzen geoeffnete/geschlossene Bloecke,
schaltbare Kommentar-Nutztexte und durch die andere Phase veraenderte
Schachtelung werden nicht semantisch nachgebildet. Die Phasenintegration
(10f) und der Transport der ausgewerteten Bedingungsmetadaten fuer Hover
(10d) bleiben eigene Aufgaben. Folding fuehrt keine Auswertung durch.

### 10d – Hover auf interner Compilersteuerung

`CompilerControlMetadata` ist die kompakte, LSP-unabhängige Projektion der
bereits abgeschlossenen `CompilerConditionalBlock`- und `SwitchedComment`-
Ergebnisse. `collectCompilerControlMetadata()` wird nach dem ersten Pass
und nach `CompilerSource.seal()` aufgerufen. Es speichert die effektive
Bedingungsschreibweise, getrennte Direktivenstellen (IF/IFDEF/IFUDEF,
ELSE, FIN) bzw. das Schaltpräfix und das tatsächliche Auswertungsergebnis.
Es findet keine erneute Auswertung, keine nachträgliche Auflösung im finalen
Scope und kein Einfügen von Bedingungsausdrücken in den effektiven AST statt.
Die bestehende semantische Referenzinfrastruktur bleibt unverändert;
Hover-Anker sind keine zusätzlichen Symbolreferenzen.

Die Anker sind SourceValues mit direkter physischer und lexikalischer
Location. Regulär lexikalisierte Argumenttokens sind einzeln adressierbar;
bei übersprungenen Bedingungen wird nur der opake Argumenttext (ohne
umgebenden Leerraum) als solcher übernommen. Kommentare, Terminatoren und
Nutztext der schaltbaren Kommentare gehören nicht zum Hover-Bereich.
Generierte oder nicht eindeutig direkt abbildbare Tokens erzeugen keinen
physischen Hover-Anker. Die Makro-Dokumentation bleibt dort maßgeblich;
phasenübergreifende Sonderfälle werden in 10f betrachtet. Direktiven eines
Blocks können aus unterschiedlichen Dateien stammen. Die Zugehörigkeit
zum Include-Vorkommen wird für jeden Anker getrennt über Source-Identität
und lexikalische Location berücksichtigt, nicht über die URI der IF-Zeile.

`Analysis.compilerControls` enthält diese Metadaten. AnalysisResultTransport
(Version 4) transportiert die Resultate und Stellen explizit, Anker über den
vorhandenen SourceValue-/SourceGraph. Der semantische Graph und der AST
benötigen keine neue Version. Der Lookup benutzt `SourceValue.contains()`
mit der vom DocumentRegistry bereits eingegrenzten SourceOffset-Position.
Mehrere passende Anker unterschiedlicher Stellen liefern kein beliebiges
Ergebnis. Bei nicht gewähltem mehrdeutigem Include-Kontext liefert die
Registry weiterhin keine AnalysisResult für diese Datei.

`CompilerControlLookup` und `CompilerControlDocumentationProvider` sind
getrennt; der Hover-Handler delegiert an sie vor Makro-/AST-Hover.
Die gemeinsame Formulierung erfolgreich ausgewerteter Bedingungen liegt
in `conditionalEvaluationDocumentation` und wird auch vom externen
PreprocessorConditionalBlockDocumentationProvider verwendet. Skipped und
Error werden ausdrücklich nicht als falsche bzw. erfüllte Bedingung
umgedeutet. Bei Error ist die Aktivität des Erstzweigs nur Recovery. Bei
ENDIF/FIN wird keine weitere Bedingung ausgewertet. Fehlender FIN bleibt
im Hover sichtbar; bei Schaltern wird neben der Aktivität des Zeilenrests
auch der Grund für eine nicht mögliche Auswertung gezeigt. Schalter, die
bereits in einem übersprungenen Zweig liegen, haben kein eigenes Resultat.
Symbolnavigation in internen Direktiven bleibt Aufgabe von 10e. Externe
Preprozessorsemantik, AST-Folding und Inaktivitätsdiagnosen bleiben
unverändert.

### 10e – Symbolnavigation in der internen Compilersteuerung

`lookupDefinitionTarget()` ist die gemeinsame, rein lesende Zielermittlung
für `textDocument/definition` und `pearl/resolveDefinitionContext`. Sie
verwendet zunächst `lookupIncludeTarget()` (externe und interne Includes),
dann die bisherige Undefinitions-/Makronavigation und anschließend die
semantische Navigation. Die bestehende Identifier-End-Fallback-Regel
bleibt erhalten. Für reguläre PEARL-Konstrukte bleiben AST-Lookup und
SPC-/Definitionsrelation maßgeblich.

Auf direkten, vom CompilerControlLookup erkannten Öffnungsankern von
IF/IFDEF/IFUDEF und schaltbaren Kommentaren wird dagegen die vorhandene
`SymbolReferenceResolutionIndex`-Bindung ausgewertet. Der Hover-Anker
begrenzt die betreffende Syntax; er ist nicht der semantische SourceValue.
Nur ein eindeutig passender Referenz-SourceValue mit derselben lexikalischen
Herkunft und einer physischen Deklaration liefert ein Definitionsziel.
Es erfolgt keine erneute Auflösung im finalen Scope. Übersprungene
Bedingungen, unbekannte Namen und synthetische Compilerkonstanten ohne
Deklarationsort liefern kein solches Ziel. Makroerzeugte Argumente behalten
die bisherigen Makroregeln; weitere Phasengrenzfälle gehören zu 10f.
`Find References` nutzt unverändert den SymbolOccurrenceIndex, der seit
08e.6k bzw. 09 die Compilerreferenzen bereits enthält; beide Richtungen
(Verwendung und Deklaration) benutzen dieselbe Symbolidentität.

F12 auf einer ausgeführten `#INCLUDE`-Direktive oder ihrem Pfad navigiert
wie bei `#include` zum Anfang der tatsächlich eingebundenen Datei, auch
bei verschachtelten oder wiederholten Includes. Nicht ausgeführte oder
fehlgeschlagene Includes haben kein Include-Ziel. Die zugehörige
`definitionTargetNavigationContext()`-Projektion prüft das wirkliche
LSP-Ziel und verwendet dessen exakte Include-Ausführung. Abfragen sind
weiterhin zustandsfrei; erst die vorhandene Client-Aktivierung bei realer
Navigation übernimmt den Kontext. Keine Änderung der Client-Protokolle,
des AST, der Sprachsemantik oder der Transportversionen ist nötig.


### 10f – Integration beider Präprozessorphasen

Die Ausführungsreihenfolge bleibt unverändert: Der externe Präprozessor
liefert seinen vollständigen expandierten Text; erst danach arbeitet der
interne Compilerpass. Intern eingebundene Dateien durchlaufen nicht erneut
den externen Präprozessor. Die LSP-Integration verändert diese Sprachregeln
nicht und führt keine zusätzliche Auswertung durch.

Der `CompilerInactiveRegionCollector` berücksichtigt jetzt auch vollständig
übersprungene generierte Makroausgaben. Die Gesamtprojektion erfolgt anhand
der originalSourceFragments des finalen Compilerinputs. Der Schlüssel für
einen Makroanker ist die exakte physische Source-Identität samt Span, nicht
URI oder Makroname. Rekursive Expansionen behalten den äußeren Aufruf als
Anker. Nur wenn das gesamte zusammenhängende generierte Textstück innerhalb
eines tatsächlich übersprungenen Bereichs liegt, wird der physische Aufruf
mit der dazugehörigen lexikalischen Location publiziert. Teilweise aktive
Ausgaben, mehrere getrennte Stücke und synthetische Zeilentrenner werden
nicht als vollständig inaktiv markiert. Direkt abbildbare Textstücke
bleiben exakt, ebenso die Zuordnung zum jeweiligen Include-Vorkommen. Die
lexikalische Länge eines CompilerInactiveRegion kann bei einem generierten
Anker von der physischen Länge abweichen. Die ursprüngliche externe
Inaktivitätserfassung bleibt davon unabhängig.

CompilerControlMetadata enthält auch für generierte Argumente und
Direktiven physische Anker mit den entsprechenden lexikalischen
Teilstücken. Ein Makro kann mehrere Anker derselben Direktivenstelle
besitzen. Der CompilerControlLookup liefert weiterhin nur eine eindeutige
Stelle, keinen beliebigen Treffer bei mehreren Direktiven. Bei gemischter
Herkunft bleiben die einzelnen Teilstücke erhalten; generierte Anker sind
keine eigenständig geschriebenen Symbolnamen. Der neue gemeinsame
`compilerMacroDocumentation()`-Einstieg zeigt zuerst die vorhandene
Makrodokumentation, dann (falls eindeutig vorhanden) das effektive
Compilersteuerungsresultat. Externe Bedingungs- und Compileroptions-Hover
behalten ihren bisherigen Vorrang. Ein mehrdeutiger Compilerresultat-Hover
wird nicht erfunden.

F12 behält die Reihenfolge ausgeführtes INCLUDE, Undefinition/Makro,
semantische Definition. Generierte Anker erlauben keinen direkten
semantischen Definitionssprung. Ein mehrdeutiger Makrotreffer oder ein
vordefiniertes Makro ohne Definition im Quelltext darf nicht auf einen
zufällig darunterliegenden semantischen Namen zurückfallen. Bei gewähltem
wiederholtem Include kann der MacroOccurrenceIndex mit der exakten
physischen Source-Identität des Vorkommens abgefragt werden. Fehlt diese,
bleibt die bisherige konservative Behandlung erhalten. FindMacroReferences
verwendet dieselbe Source-Eingrenzung auch beim Identifier-End-Fallback.
Die semantischen Referenzen an generierten Compilerargumenten bleiben
für Usage und Referenzsuche von der eigentlichen Konstantendeklaration
unverändert erhalten. Bei einem tatsächlich ausgeführten INCLUDE mit
makrogeneriertem Pfad bleibt das Dateiziel maßgeblich.

Es werden keine neuen Transportfelder benötigt: Die vorhandenen
SourceValues, SourceGraph- und CompilerInactiveRegion-Verträge aus
10a–10e tragen die zusätzlichen Anker vollständig. Folding bleibt
physisch/kontextfrei und rekonstruiert keine makrogenerierten Blöcke.
Über Dateigrenzen oder sich überkreuzende bedingte Strukturen wird keine
künstliche gemeinsame Faltung erzeugt. Semantische Tokenprioritäten und
die konservative Behandlung von Makro-Hervorhebungen bei wiederholten
Includes bleiben unverändert. Damit sind die beiden Phasen weiterhin
getrennt auswertbar; nur ihre bereits auf Originalpositionen projizierten
Ergebnisse werden im LSP zusammengeführt.


### Lexikalische Diagnosen in inaktiven Compilerbereichen (V0.5.1 Paket 05)

Die PowerPC-Compilerproben J00–J03 (RTOS-UH PEARL90 16.7-M, Runde 6)
bestätigen den zeilenorientierten internen Überspringmodus aus 08d.3:
J00 akzeptiert aktiven Quelltext unmittelbar hinter dem ELSE-Semikolon;
J02 (nicht abgeschlossener Blockkommentar) und J03 (nicht abgeschlossenes
Zeichenkettenliteral) enden ohne Fehler, weil der inaktive Zweig nicht
lexikalisiert wird. In J01 wird sogar ein am Zeilenanfang stehendes FIN
innerhalb eines geschlossenen inaktiven Blockkommentars als strukturelle
Direktive erkannt. Der danach aktive Kommentarabschluss und die weiteren
Direktiven führen zu Fehlern. Das ist keine normale Kommentarbehandlung,
sondern eine Eigenschaft des inaktiven Scans. Der bestehende Compiler-Lexer
und die Direktivenbarrieren bleiben unverändert.

**Diagnoseverantwortung:** Der erste Lexer muss weiterhin Originaltokens
und Kommentargrenzen für externe Präprozessierung und Editorfunktionen
liefern. Seine PEARL-Lexerdiagnosen sind jedoch vorläufig: Erst nach der
externen Textexpansion und der internen Aktivitätsauswahl ist bekannt,
welcher Text tatsächlich als PEARL lexikalisiert wird. Der zweite Lexer
ist daher allein maßgeblich für PEARL-Lexerdiagnosen. Dies vermeidet sowohl
Fehler in übersprungenen Compilerzweigen als auch doppelte Meldungen für
aktive lexikalische Fehler. Auch Makroexpansionen können einen zunächst
ungültigen Text in einen gültigen Kommentar verwandeln.

`Preprocessor.createExpandedFromSource()` sammelt die erste Lexikalisierung
in einer separaten ProblemCollection. Der externe Präprozessor übernimmt
ausschließlich die lexikalischen Probleme, deren Anfang innerhalb eines
von ihm tatsächlich verarbeiteten externen Direktivenrahmens liegt. Das
Ende des konsumierten Rahmens wird am Eingabestrom bestimmt, nicht durch
Suche nach Direktiven im Quelltext. Die bisherige externe Syntax- und
Tool-Diagnostik bleibt erhalten, auch wenn eine externe Direktive später
in einem intern inaktiven Zweig liegen würde. Rekursive externe Includes
verwenden dieselbe Trennung; übernommene Lexerdiagnosen tragen die exakte
Include-Vorkommenskennung. Die übrigen vorläufigen Probleme werden nicht
publiziert. Keine nachträgliche Filterung nach URI, Inaktivitätshinweisen
oder Meldungstext; auch teilweise aktive Makroausgaben bleiben korrekt
über den tatsächlichen Compiler-Lexer diagnostizierbar.

`preprocessCompilerInput()` benutzt den neuen Einstieg sowohl im Validator
als auch bei der Snapshot-Erfassung. `runCompilerFirstPass()` behält seine
getrennte Compiler-Lexer- und Parser-ProblemCollection; der Validator
veröffentlicht diese wie bisher mit ihrer Source-Herkunft. AST, Semantik,
Inaktivitätsmetadaten, Problem- und Wireformate bleiben unverändert.
Direkte Lexer-Aufrufe und die historischen tokenbasierten Testeinstiege
behalten ihre bisherige API; die Behandlung bereits publizierter
Root-Lexerdiagnosen liegt dort weiterhin beim Aufrufer.

**Grenze des Pakets:** Die erste Tokenisierung und externe Makroexpansion
werden nicht umgebaut. Ein von ihr als Kommentar oder Literal erkannter
Mehrzeilenbereich wird weiterhin als solcher an die externe Verarbeitung
übergeben. Die Proben J01/J02 belegen das interne Überspringen, nicht eine
abweichende externe Makroexpansion innerhalb solcher Originaltokens.
Dieses Paket fügt keinen zweiten externen Durchlauf und keine Abhängigkeit
des externen Präprozessors von internen Bedingungen hinzu. Schaltbare
Kommentare innerhalb grammatischer Produktionen gehören zu Paket 06.

Referenzimplementierungen:
- `/src/server/preproc/preprocessor.ts`
- `/src/server/validation/compilerFirstPass.ts`
- `/src/server/validation/tests/inactiveCompilerLexicalDiagnostics.test.ts`


### Schaltbare Kommentare innerhalb grammatischer Produktionen (V0.5.1 Paket 06)

Die PowerPC-Compilerproben N04–N09 (RTOS-UH PEARL90 16.7-M, Runde 10)
bestätigen: aktive und inaktive Fortsetzungen einer DCL-Deklaration (INIT,
N04), eines Ausdrucks (N05) und einer PROC-Parameterliste (N06) sind
zulässig. Mehrere Schalter auf derselben physischen Zeile (N07) werden in
Quellreihenfolge erreicht; der zweite Schalter darf die gerade vollständig
vereinbarte INV-Konstante verwenden. `#DEFINE` und `#INCLUDE` in einem
aktivierten Nutztext (N08/N09) werden hingegen nicht ausgeführt und erzeugen
je einen Syntaxfehler. Für andere Direktiven im Nutztext verallgemeinern
wir vorläufig dieselbe Einschränkung.

**Explizite Fortsetzungsgrenze:** `ParserBase.processSwitchedComment()` ist
nun der gemeinsame Weg für Schalter an Listengrenzen und innerhalb von
Produktionen. `skipProductionTrivia()` konsumiert gewöhnliche Trivia und
wertet einen tatsächlich erreichten Schalter synchron über den vorhandenen
`ParserCompilerDirectives`-Empfänger aus. Das Präfixtoken wird erst danach
verbraucht; aktiver Nutztext bleibt regulärer PEARL-Tokenstrom, inaktiver
Nutztext bleibt opak. `SwitchedCommentPosition` ergänzt die vorhandenen
Listenpositionen um `production`, ohne strukturellen Direktiven zusätzliche
zulässige Positionen einzuräumen. Die Auswertung selbst bleibt unverändert
im InternalPreprocessor/SwitchedCommentEvaluator mit EarlySemanticPass.

Diese Operation ist ein ausdrückliches Opt-in der konsumierenden Grammatik,
nicht Bestandteil von `current()`, `next()`, `peek()`, dem allgemeinen
`skipTrivia()` oder `synchronize()`. Insbesondere dürfen die Trivia-Aufrufe
nach dem abschließenden Semikolon nicht den nächsten Schalter auswerten:
die umgebende Deklarationsliste muss zuvor `processNode()` aufrufen, bzw.
der Scope-Parser den Kopf oder das Ende semantisch übernehmen. N07 und
ein zusätzlicher Test nach PROC-Kopf/END sichern diese Reihenfolge ab.
Eine noch nicht abgeschlossene DCL stellt ihre Namen nicht vorzeitig zur
Verfügung. Strukturelle Direktiven bleiben an allen bisherigen Barrieren.

Der `RecordingTokenStream` der StatementExpressionParser-Integration leitet
nur die Freigabe des aktuellen Schaltpräfixes an den Live-Stream weiter und
übernimmt dessen Präfixtoken nicht in die aufgezeichneten PEARL-SourceValues.
Der Ausdruckskontext erhält den vorhandenen Direktivenempfänger; er löst keine
zweite semantische Traversierung aus. AST-Knoten, Bindungen, Original- und
lexikalische Locations sowie die Inaktivitäts- und Kontrollmetadaten bleiben
auf den vorhandenen Wegen erhalten. Kein neues Transportformat.

**Direktiven im Nutztext:** Der Compilerlexer kennt das Ende der aktivierten
physischen Zeile. Er diagnostiziert einen dort erreichten Direktivenanfang
`#` und überspringt für die Recovery den restlichen Zeilentext, ohne einen
Direktivenrahmen, ein künstliches Kommentar-Token oder INCLUDE-Anfragen
zu erzeugen. Das greift nicht innerhalb regulärer Literale oder Kommentare.
Inaktive Schalter erzeugen weiterhin keine lexikalischen Fehler. Der erste
Lexer und der externe Präprozessor bleiben opak gegenüber dem Nutztext.
Die Recovery bis EOL ist eine Implementierungsentscheidung; weitere
Kombinationen mit fehlerhaftem Nutztext sind nicht am Originalcompiler geprüft.

**Abgrenzung:** Die belegten Fortsetzungen und die daran beteiligten
Unterproduktionen (Typen, INIT, formale Parameter, Ausdrücke, Namen) werden
unterstützt. Die allgemeine Lookahead-Barriere bleibt ausdrücklich bestehen.
Ein Schalter *hinter* einem noch nicht konsumierten mehrdeutigen Präfix
(z.B. im gemeinsamen Klammerteil von Assignment und implizitem CALL,
oder bei der Unterscheidung virtueller und konkreter Dimensionen) kann nicht
spekulativ aufgelöst werden. Solche zusätzlichen Positionen erfordern eine
konsumierende, gemeinsame Präfixgrammatik und weitere Compilerproben; sie
werden nicht durch ein Abschalten der Barriere oder durch Zurückrollen von
Semantik emuliert. Weitere nicht explizit freigegebene Grammatikpositionen
bleiben ebenfalls offen. Recovery bleibt grundsätzlich konservativ.


### Dauerhafte Integration der Original-Compilerproben (V0.5.1 Paket 07)

Die 100 Originalproben der Runden 5–10 (PowerPC-RTOS-PEARL90-16.7-M)
werden gemeinsam mit ihren unveränderten Compilerlistings und Includes unter
`validation/tests/fixtures/rtosUhCompilerProbes/` versioniert. Die Listings
sind die Referenz für das beobachtete Compilerverhalten; die ursprünglichen
README-Erwartungen dokumentieren lediglich die Versuchsfragen. Originale
Zeilenenden bleiben erhalten. Frühere fachbezogene Regressionstests bleiben
unverändert bestehen.

`validation/tests/rtosUhCompilerProbes.test.ts` verwendet den produktiven
`Validator` im Snapshot-Betrieb mit expliziter Compilerfamilie PowerPC und
isoliertem Include-Resolver. Die Suite gehört zur normalen Testentdeckung.
Es ist weder eine RTOS-UH-Installation noch eine Ausführung der PEARL-Proben
notwendig. Geprüft werden Vollständigkeit der Paare, Listing-Fehlersummen,
Fehler auf Originalquelltextzeilen, semantische Diagnosecodes, zusätzliche
fachliche Warnungen und ausgewählte Ergebnisse der Compilerbedingungen.
Semantische Codes stammen direkt aus dem SemanticContext; die produktive
Problem-Abbildung wird dabei nicht geändert. Editorbezogene Hinweise und
Symbolnutzungswarnungen werden nicht mit Compilerfehlern gleichgesetzt.

Abweichungen sind ausschließlich einzeln und explizit dokumentiert: J01
(zusätzliche ELSE-Recovery-Diagnose), sieben abgebrochene REF-INV-RETURN-
Proben (nur primärer Fehler statt Folgefehler) und seinerzeit M30
(bewusste Warnung bis zur Klärung widersprüchlicher Befunde, Paket 02;
nach TEST11 korrigiert). Die Sicherheitswarnungen
und ALT-Warnungen sind eigenständige LSP-Erwartungen. Die detaillierte
Zuordnung und Anleitung zur Aufnahme weiterer Runden steht in der README
am Fixture-Bestand. Eine automatisierte Übernahme der Ist-Diagnosen des
LSP als Soll-Werte ist nicht vorgesehen.

Paket 07 ändert keine produktive Compiler-, Parser- oder LSP-Logik.

### Abschlusskorrekturen V0.5.1 (externes Referenzprojekt)

Das externe Referenzprojekt bleibt ausserhalb des Repositorys. Die neuen
Regressionstests bestehen aus eigenstaendigen, reduzierten PEARL-Programmen.
Die folgenden Anpassungen sind unabhaengig von der noch offenen
Operatoraufloesung.

**SPC-/REF-PROC-Parametergruppen:** Die optionale dokumentierende Namensliste
verwendet `OneIdentifierOrListNode`. Eine syntaktische Gruppe besitzt genau
einen Typ-Unterbaum und eine optionale virtuelle Dimensionsliste. Die
Semantik expandiert die Gruppe im `SemanticTypeResolver` in einzelne
Parameter; der `ProcedureParameterNameIndex` expandiert in derselben
Reihenfolge die dokumentierenden SourceValues. Es entstehen keine
Symboldeklarationen aus diesen Namen. Die gemeinsame oeffnende Klammer von
Namensliste und virtueller Dimensionsliste wird konsumiert, danach anhand
Identifier versus Komma/Schlussklammer unterschieden. Hierzu werden die
vorhandenen beiden Parserproduktionen wiederverwendet; kein spekulativer
Lookahead ueber eine Compilerbarriere, kein duplizierter Typ-Unterbaum.
Die erweiterte Grammatik ist aus einem realen Quelltext abgeleitet, nicht
durch ein separates Originalcompilerlisting fuer dieses Modul bestaetigt.

**Virtuelle IDENT-Felder:** `resolveIdentificationFieldType` loest an der
Elementgrenze eines virtuellen Nicht-REF-IDENT-Formals einfache skalare
TYPE-Aliase auf beiden Seiten auf. Der bisherige Vergleich von Rang und
exaktem Elementtyp bleibt erhalten. Unaufloesbare Aliase liefern kein
zusaetzliches Kompatibilitaetsurteil. Benannte zusammengesetzte Elementtypen
behalten ihre bisherige Identitaet; keine rekursive Aufloesung von STRUCT-
Komponenten, keine Aenderung an REF-Feldern, Wertuebertragungen oder
SPC/PROC-Signaturidentitaet. Diese enge Regel deckt den beobachteten
CHAR-Alias-Fall ab; weitere Formen sind durch Originalcompilerproben zu
klaeren.

**DATION IDENT:** Bei explizit INOUT spezifiziertem Aktualparameter ist
jeweils IN oder OUT als Formalrichtung kompatibel. Der vorhandene
`dationSupportsDirection` prueft die Einzelrichtung. Klassenwechsel,
Richtungsverbreiterung und ungeklaerte Aktualrichtungen werden dadurch
nicht zugelassen. Die bisherige formale Wildcard ohne Richtungsangabe sowie
NIL-Regeln bleiben unveraendert. `semanticTypeEquals` bleibt exakt, auch
bei der SPC/PROC-Signaturpruefung. Die gerichtete Aufrufkompatibilitaet ist
vorlaeufig aus dem Referenzquelltext und den DATION-Faehigkeiten abgeleitet;
gezielte Originalcompilerproben fehlen noch.

**MODE und MODEND:** Eine MODE-Anweisung speichert ihre kommaseparierten
Optionen als geordnete SourceValue-Liste. `resolveModuleHeaderControls`
uebernimmt sie in derselben Reihenfolge, jede Option hat ihre eigene
Diagnose-/Hover-Position. Der Header bestimmt weiterhin die
Modulkonfiguration, auch beim EarlySemanticPass. Die MODE-Listengrammatik
ist aus dem Referenzquelltext abgeleitet; eine eigene Originalcompilerprobe
steht aus. Der Modulabschluss MODEND DEBUG ohne MODE=DEBUG ist durch ein
fehlerfreies Originalcompilerlisting (PowerPC 16.7-M) belegt und kein
Fehler. Er aendert nicht rueckwirkend die Headerkonfiguration. Die bisherige
Pruefung MODE=DEBUG ohne MODEND DEBUG bleibt bis zur getrennten empirischen
Klaerung bestehen.

Die AST-Graph-Transportversion steigt wegen der beiden Syntaxfelder
(Identifiergruppe und MODE-Liste) von 3 auf 4. Die vorhandenen
Node-/SourceValue-Referenzen bleiben erhalten; keine neuen semantischen
Transporttypen. Der Regressionstest prueft den Roundtrip, Parent-Links,
SourceValue-Lookup und MODE-Hover. Der LSP und seine Worker muessen gemeinsam
neu gebaut werden; alte AST-Graph-Nachrichten werden nicht stillschweigend
als Version 4 gelesen.

Namens-, Arity- und SPC/PROC-Konflikte im externen Referenzprojekt bleiben
normale Diagnosen. Es gibt keine projektspezifischen Ausnahmen oder Filter.

### Semantisches Operatormodell (V0.5.2, Paket 01)

`OperatorDeclarationIndex` besitzt die Identitaet der im abschliessenden
Semantikpass eingefuehrten OPERATOR-Deklarationen. Ein `OperatorOverload`
verweist auf den Original-AST-Knoten, den Original-SourceValue der Schreibweise,
den umgebenden Scope, die geordneten Operanden und den Ergebnistyp. Die
Operanden erweitern `ProcedureParameterType` um ihren SourceValue; Typaufloesung,
Expansion der Parameterpositionen und INV-/IDENT-Attribute werden mit PROC
geteilt. Benannte Typen bleiben erhalten und werden nicht fuer den Index auf
ihren zugrundeliegenden Typ reduziert. Unvollstaendig aufgeloeste Typen sind
weiterhin als solche darstellbar. Syntaktisch unvollstaendige Namens-/RETURNS-
Header und unzulaessige Operandenzahlen oder Namensgruppen werden nicht als
Ueberladung registriert.

Die Sichtbarkeit verwendet dieselbe persistente Environment-Kette wie normale
Deklarationen, jedoch einen getrennten Eintrag `introducedOperator`. Ein
OPERATOR wird im umgebenden Environment vor der Analyse seines Rumpfs
registriert; nach dem Rumpf steht dieses Environment fuer folgende Knoten zur
Verfuegung. Der eigene Scope und seine formalen Parameter bleiben unveraendert.
`visibleOperatorOverloads` sammelt passende Schreibweise und Stelligkeit entlang
`previous` und `outer`; es gibt keine Mutation von aelteren Environment-Staenden
und keine Uebernahme lokaler Operatoren in einen Geschwisterscope. Die Reihenfolge
(neueste/zunaechst lokale Eintraege) ist keine Ueberladungsrangfolge. Normale
Namensaufloesung, DeclarationIndex und SymbolKind bleiben unveraendert.

Die Einfuehrung vor dem Rumpf und die lexikalische Kandidatensammlung sind
vorlaeufig analog zu PROC und muessen durch RTOS-UH-Proben abgesichert werden
(insbesondere Selbstreferenz, Vorwaertsverwendung und Verdeckung). Der Index
entscheidet weder ueber Signaturgleichheit noch ueber die Anwendbarkeit eines
Operators, implizite Konversionen, Praezision, INV/IDENT oder Vorrang vor den
Standardoperatoren. Diese Regeln gehoeren in den nachfolgenden Resolver.
Der Index ist vorerst nur Bestandteil des SemanticAnalysisState; es entstehen
noch keine Operatorbindungen und kein neues Transportformat. Die bestehende
Ausdruckssemantik und ihre Diagnosen bleiben in Paket 01 unveraendert.

### Aufloesung von Operatorueberladungen (V0.5.2, Paket 02)

`ExpressionTypeResolver` behaelt die vorhandene Standardoperatorsemantik
und loest beide Operanden nur einmal auf. Wo kein anwendbarer Standardoperator
existiert, fragt er fuer die syntaktisch bereits unterstuetzten ueberladbaren
symbolischen Operatoren den `OperatorOverloadResolver` mit den originalen
(deklarierten, nicht vorzeitig entfalteten) Operandentypen und dem aktuellen
Environment. Insbesondere bleiben benoetigte TYPE-Identitaeten und die
Stelligkeit erhalten. Eine erfolgreiche Aufloesung liefert den deklarierten
Ergebnistyp, einschliesslich TYPE-Alias; nachfolgende Zuweisungs-, RETURN- und
Ausdruckspruefungen arbeiten damit wie bisher. Die Zuordnung vom originalen
Operator-SourceValue zur konkreten `OperatorOverload`-Identitaet wird im
`SemanticAnalysisState.operatorBindings` erfasst. Paket 03 uebernimmt sie
in SemanticContext, Transport und LSP; keine kuenstlichen Symbole.

Die Kandidatenpruefung verwendet die existierende Parameterpruefung fuer PROC
und ENTRY mit einem diagnosefreien Pruefkontext. Nur der eindeutig gewaehlte
Kandidat wird mit dem produktiven Diagnosekontext erneut geprueft. Damit
entstehen weder spekulative IDENT-Fehler noch Schutzverlustwarnungen aus
verworfenen Kandidaten. Typidentitaet, Parameterkompatibilitaet und die Wahl
zwischen mehreren passenden Signaturen sind getrennte Entscheidungen.
Vorlaeufig gilt je Operand: exakte deklarierte Typidentitaet vor exakter
aufgeloester Typidentitaet vor einer durch die Parameterregeln akzeptierten
Konversion. Verschiedene nominale STRUCT-Typen werden nicht allein aufgrund
identischen Layouts gleichgesetzt. Ein Kandidat muss in jeder Position
mindestens gleich gut und in einer besser sein, um einen anderen zu
verdraengen. Deklarationsreihenfolge und Ergebnistyp sind keine Rangregeln.
Gleichrangige bzw. nicht vergleichbare beste Kandidaten erzeugen die Diagnose
`semantic.ambiguous-operator` mit den Deklarationsorten. Unaufgeloeste
Operandentypen oder unvollstaendige Kandidatensignaturen begruenden keine
willkuerliche Bindung. Existiert kein passender Kandidat, gelten weiterhin
die vorhandenen Operandendiagnosen; bei sichtbaren, sicher unpassenden
Kandidaten wird ein Operandentypfehler gemeldet.

Die bisherige Standardoperatorsemantik hat Vorrang vor den Erweiterungen.
Dies, die nominelle STRUCT-Identitaet, das Verhalten bei Konversionen,
REF-/IDENT-Sonderfaellen, symbolischen Vergleichsaliasen und lexikalischer
Verdeckung muessen noch durch gezielte Originalcompilerproben abgesichert
werden. Gleiche Konversionsraenge werden nicht durch erfundene Praezisions-
abstaende oder implizite Praeferenz von IDENT gegen VALUE unterschieden.
Benutzerdefinierte Bezeichner als Operatoranwendungen und deren Praezedenz
sind nicht Gegenstand dieses Pakets; es erweitert die Grammatik nicht.
Ebenso bleiben NIL-Operatoren und allgemeine kontextuelle REF-Arithmetik
ausserhalb der belegten Regeln unveraendert. Es gibt noch keine gesonderte
Diagnose fuer doppelte Deklarationen ohne Anwendung.

Das fehlerfrei uebersetzte externe Referenzprojekt HTTP-Server belegt eine
Operator-spezifische IDENT-Ausnahme: Ein temporaeres STRUCT-Ergebnis einer
bereits aufgeloesten Operatoranwendung kann durch einen nachfolgenden
`INV ... IDENT`-Operanden identifiziert werden. Dies gilt auch mit Klammern
und auf beiden Seiten eines dyadischen Operators. Der Resolver liefert der
gemeinsamen Parameterpruefung dafuer explizit einen Herkunftsnachweis.
Dieser erlaubt nur nicht-REF-STRUCT-Ergebnisse bei geschuetzten STRUCT-
Formalparametern; Typkompatibilitaet und alle weiteren Pruefungen bleiben
wirksam. Es aendert sich weder die allgemeine Objektklassifikation noch die
Adressierbarkeit gewoehnlicher Werte oder PROC/ENTRY-Aktualparameter.
Ob auch andere temporaere Werte zugelassen sind, bleibt Compilerproben
vorbehalten. Der Quelltext des Referenzprojekts bleibt ausserhalb des
Repositories; die Tests verwenden kleine eigenstaendige Programme.

### Operatorbindungen in der LSP-Infrastruktur (V0.5.2, Paket 03)

Der abschliessende Semantikpass projiziert die im `OperatorDeclarationIndex`
registrierten Ueberladungen und die in `operatorBindings` getroffenen
Entscheidungen in einen `OperatorBindingIndex` im `SemanticContext`. Die
`OperatorSignature` enthaelt den originalen Deklarations-SourceValue,
Operandennamen, Typen und Transferattribute sowie den Ergebnistyp. Der
fertige Index enthaelt keine Scopes, Environments oder lebenden
`OperatorOverload`-Objekte. Eine Anwendung verweist auf genau den
Deklarations-SourceValue; Schreibweise, typgleiche Signatur und physischer
Dateioffset sind keine Identitaetskriterien. Die Indexbildung erfolgt vor
Publikation der Analyse, nicht bei einer LSP-Anfrage. Auch die Kopien des
SemanticContext mit zusaetzlichen Diagnosen oder Symbolverwendungsdaten
behalten diesen Index.

Die monadischen und dyadischen DocumentationProvider zeigen bei einer
gebundenen Anwendung die konkrete Signatur und den bereits aufgeloesten
Ausdruckstyp. Die OPERATOR-Deklaration verwendet dieselbe Darstellung.
Die bestehende Include-Herkunftsdokumentation verwendet den Ort der
Operator-Deklaration. Ungebundene Standardoperatoren und fehlerhafte
Anwendungen behalten die bisherige generische Dokumentation. Es findet
keine spekulative Auswahl eines Kandidaten beim Hover statt.

Go to Definition verwendet den gebundenen Deklarations-SourceValue und
somit die vorhandene DefinitionTarget- und Include-Kontext-Infrastruktur.
Find References verwendet zusaetzlich zum SymbolOccurrenceIndex die
Vorkommensgruppen des OperatorBindingIndex; includeDeclaration,
Quelltextabbildung, Sortierung, Deduplizierung und die Auswahl der
Include-Ausfuehrung bleiben gemeinsam. Operatoren werden nicht als
kuenstliche Symbole eingefuehrt. Mehrdeutige physische Zuordnungen ohne
gewaehlte Include-Ausfuehrung liefern kein geratenes Navigationsziel.
An einer bereits erkannten Operatorposition unterbleibt der
Identifier-End-Fallback auf einen links benachbarten Bezeichner. Die
Operator-Klassifikation des Compilers bleibt dafuer massgeblich. Die
Macro-Prioritaet bleibt erhalten. Der OperatorHighlightCollector markiert
registrierte Operatornamen an Deklarationen zusaetzlich als Declaration;
Anwendungen bleiben Operator-Tokens.

Die SemanticGraph-Transportversion steigt von 3 auf 4, die umschliessende
AnalysisResult-Transportversion von 4 auf 5. Deklarationen, Operandennamen,
Typen und Bindungen referenzieren die vorhandenen SourceValue- und Type-IDs;
der Decoder rekonstruiert den Index ohne Namensaufloesung und lehnt
unbekannte Bindungsziele und doppelte Map-Schluessel ab. Der AST-Graph und
das Symbolmodell werden nicht geaendert. Server und Worker muessen gemeinsam
gebaut werden. Transport- und Navigationstests pruefen insbesondere zwei
verschieden typisierte Deklarationen aus derselben wiederholt eingebundenen
Datei, identische SourceValues innerhalb des dekodierten Graphen sowie
Standardoperatoren und mehrdeutige Anwendungen ohne Bindung. Das externe
HTTP-Referenzprojekt bleibt ausserhalb des Repositories. Rename, freie
Operatorbezeichner in Ausdruecken und zusaetzliche Aufloesungsregeln sind
nicht Gegenstand dieses Pakets.

Die VS-Code-Sprachkonfiguration ergaenzt die Identifier-Worterkennung um
alle symbolischen Namen der OPERATOR-Grammatik (mehrstellige vor
kurzen Operatoren). Dies ist eine Editor-Interaktionsregel, keine zweite
Lexer- oder Typsemantik: Die Strg+Hover-Linkanzeige von VS Code setzt
`getWordAtPosition` voraus. Bei Definition und References wird ausserdem
am rechten Rand eines physisch vorhandenen, eindeutig gebundenen Operators
vor Whitespace bzw. EOF einmal auf das letzte Operatorzeichen zurueckgegangen.
Exakte Treffer haben Vorrang. Ungebundene Standardoperatoren, mehrdeutige
Include-Ausfuehrungen und andere Nachbartokens werden nicht umgedeutet.
Die Compiler-Locations bleiben halboffen; der Fallback findet nur in der
LSP-Schicht statt. Der HTTP-Server bleibt extern; die Regression verwendet
kleine Vergleichsoperator-Beispiele mit und ohne Worker-Transport.

### Operator-Compilerproben und Regression (V0.5.2, Paket 04)

Die 100 bereits gemessenen Original-Compilerproben der Runden 5 bis 10
bleiben unveraendert. Die neue Runde OPERATOR11 (O00 bis O35) ist ein
Versuchsbestand, noch kein Originalcompiler-Orakel. Die PEARL-Quellen
liegen separat von den bereits gemessenen Runden und werden mit
`EX RUNTEST` auf RTOS-UH ausschliesslich uebersetzt (CO=NO), nicht
ausgefuehrt. Das externe HTTP-Referenzprojekt bleibt ausserhalb des
Repositories. Die Proben enthalten insbesondere auch absichtlich
fehlerhafte bzw. rekursive Konstruktionen.

Die Versuche trennen exakte FIXED-Praezision, Literalpraezision, implizite
Konversionen und konkurrierende Rangkombinationen (O00-O09), Vorrang der
Standardoperatoren und Ergebnis-Kontext (O10-O11), nominelle TYPE-Identitaet
und Aliasbildung (O12-O14), doppelte Signaturen und unterschiedliche
Ergebnistypen (O15-O17), INV/IDENT und temporaere Ergebnisse (O18-O25),
Sichtbarkeit in Quelltextreihenfolge und Selbstreferenz (O26-O27),
monadische und symbolische Vergleichsoperatoren einschliesslich Alias
(O28-O30), freie Operatorbezeichner (O31-O32) sowie Transfer- und
Konversionsrangregeln (O33-O35). Verschiedene Ergebnistypen machen die
Kandidatenauswahl teilweise ueber die Zuweisung pruefbar; dies ist kein
unabhaengiger Beweis fuer die Auswahl, falls der Compiler den Ergebnistyp
selbst in die Aufloesung einbezieht. Zusammengehoerige Kontrollproben
sind deshalb gemeinsam auszuwerten.

`rtosUhOperatorProbes.test.ts` prueft in der produktiven Validator-Pipeline
mit expliziter Compilerfamilie powerpc die derzeitigen, bewusst vorlaeufigen
LSP-Erwartungen: Anzahl der Deklarationen, konkrete Bindungsziele in
Quelltextreihenfolge, primaere Fehlerorte und semantische Fehlercodes,
keine zusaetzlichen fachlichen Warnungen sowie die Integritaet des
OperatorBindingIndex vor und nach einem vollstaendigen Worker-Transport.
Die Vollstaendigkeit des Quellbestands und des RUNTEST-Skripts wird
separat geprueft. O31/O32 dokumentieren explizit die noch nicht
unterstuetzten Anwendungen frei benannter Operatoren. Deren Praezedenz,
weitere lexikalische Verdeckungsfaelle in inneren Scopes und weitere
REF-Sonderfaelle sind durch diese Runde nicht abschliessend geklaert.

Erst nach Erhalt und fachlicher Auswertung der echten LP-Dateien werden
Quellen und Listings in den gemessenen Orakelbestand uebernommen und
abweichende Regeln im Compiler begruendet angepasst. Ein bestandener
vorlaeufiger LSP-Test ist keine Aussage ueber das RTOS-UH-Verhalten.
Paket 04 aendert keine produktive Semantik, keinen Parser und keine
Transportversion; die noch unbestaetigten Regeln aus Paket 02 bleiben
unveraendert. V0.5.2 kann als PreRelease mit der belegten HTTP-Referenz
freigegeben werden; die allgemeine Operatorsemantik bleibt vorlaeufig.


### Vermessene Compilerproben der Runde 11 (nach V0.5.2)

Die am 03.12.2026 gemessenen Original-Listings aus `TEST11.tar.gz` liegen
in zwei getrennten Rundenverzeichnissen `OPERATOR11` und `TEST11` unter den
bestehenden Validierungsfixtures. Die OPERATOR11-Quellen und die
Begleitdateien stimmen bytegenau mit Paket 04 ueberein. Die beiden
Runden haben jeweils eigene O-Nummern; Proben werden deshalb immer mit
Rundenname identifiziert. 36 Operatorproben (20 fehlerfrei, 13 mit
Fehlern beendet, 3 Abbrueche) und 13 REF-Proben (2/9/2) erweitern den
Originalbestand von 100 auf 149 Programme. `rtosUhProbeListing.ts`
zentralisiert die bestehende Listing-Auswertung und prueft fuer Runde 11
zusaetzlich die im Listing wiedergegebenen Originalquelltextzeilen.

Fuer OPERATOR11 bleiben die Bindungs- und Diagnoseerwartungen aus Paket 04
bis zu einer fachlichen Regelkorrektur bestehen. Der gemessene primaere
Fehlerort wird separat geprueft; 14 konkrete Abweichungen (einschliesslich
O31/O32 am Deklarationsort statt am Anwendungsort) sind als OPEN markiert.
TEST11 hat acht entsprechend markierte Abweichungen. Die Tests sind kein
Nachweis der Kompatibilitaet fuer diese offenen Faelle. Insbesondere
wird aus einem fehlerfreien Listing keine Bindungsidentitaet erfunden.
Die 100 aelteren Originalproben und ihre Erwartungen bleiben unveraendert.

Beobachtete Regeln und daraus folgende offene Entscheidungen:

- OPERATOR11/O01-O05 bestaetigen die geprueften Praezisions- und
  Literalfaelle. O06/O07 lehnen die Uebergaenge FIXED(15) <-> FIXED(31)
  ab. O08 akzeptiert FIXED(7) bei vorhandener 15er und 31er Ueberladung;
  Speicher-/Typklassen statt normaler PROC-Konversion sind eine Hypothese,
  noch keine allgemeine Rangregel. O09 wird abgelehnt; das Listing
  belegt nicht unsere derzeitige Mehrdeutigkeitsdiagnose.
- O10/O11 bestaetigen den Vorrang der getesteten Standardaddition.
  O12 lehnt verschiedene nominale STRUCT-Typen ab, O13 akzeptiert den
  Alias desselben Typs. O14 lehnt den skalaren Alias-Versuch ab. O15-O17
  akzeptieren doppelte Operandensignaturen (auch mit unterschiedlichen
  Resultattypen). Eine Auswahl der ersten passenden Deklaration ist mit
  den Ergebnissen vereinbar, aber nicht bewiesen: O17 muss gegen
  umgekehrte Reihenfolge und alternativen Zuweisungstyp kontrolliert
  werden. Keine vorschnelle Einfuehrung des Resultatkontexts in die
  Ausdruckssemantik oder willkuerliche Bindung fuer die LSP-Navigation.
- O18-O21 bestaetigen INV-Schutz und die temporaere STRUCT-IDENT-Ausnahme.
  O22 (skalares Operatorergebnis) und O23 (STRUCT-PROC-Ergebnis) sind
  zusaetzlich akzeptierte temporaere Operanden an INV IDENT. O24 lehnt
  dasselbe STRUCT-Operatorergebnis als PROC-IDENT-Aktualparameter ab.
  O25 bestaetigt REF IDENT. Die Ausnahme bleibt operatorbezogen, nicht
  eine Aenderung der allgemeinen Objektklassifikation.
- O26/O27 bestaetigen fehlende Vorwaertssichtbarkeit und Selbstreferenz.
  O28 scheitert am Kopf eines monadischen Minusoperators, O31/O32 am
  frei benannten Operator mit Not(yet)Implemented. Keine Aussage ueber
  alle monadischen Operatornamen aus O28 allein. O29/O30 bestaetigen
  /= und NE als Anwendung derselben Ueberladung. Kanonischer Lookup-
  Schluessel ist von originalem SourceValue und Bindungsidentitaet zu
  trennen; weitere Vergleichsaliasse sind gesondert zu pruefen.
- O33/O34 lehnen die getesteten Faelle ab, in denen V0.5.2 von einer
  exakten aber unpassenden IDENT-Signatur zu einem breiteren VALUE- bzw.
  INV-IDENT-Kandidaten wechselt. Sie unterscheiden nicht allein zwischen
  einer strikten Typklassenregel und Auswahl vor der Transferpruefung;
  dafuer werden Kontrollproben mit identischen Operandentypen benoetigt.
  O35 lehnt die FLOAT-zu-FIXED-Kombination ab.
- TEST11/O00-O05/O12 bestaetigen M30 fuer verschiedene CHAR-Literale und
  Prozedurruempfe. Der fruehere widerspruechliche Kommentar in Regression24
  ist nicht durch ein passendes Listing belegt. Die vorlaeufige Warnung
  kann auf Grundlage der Wiederholungsproben in einem gesonderten
  Korrekturschritt zur Fehlerdiagnose werden (M30 und Regression24-Tests
  gemeinsam ueberarbeiten); O06 bestaetigt REF INV STRUCT[] per value.
- TEST11/O07-O09 bestaetigen geschuetzte REF-Ergebnistypen als unzulaessig
  auch ueber TYPE-Alias, SPC ENTRY und REF PROC. O11 ist die akzeptierte
  schreibbare REF-Alias-Kontrolle. O10 lehnt einen geschuetzten REF-
  OPERATOR-Ergebnistyp ab, verwendet aber zugleich einen monadischen
  Operator; eine dyadische Kontrollprobe isoliert die Ergebnisregel.
  Die vorhandene `resolveProcedureResultType()`-Infrastruktur ist fuer
  die spaetere einheitliche Ergebnistypregel wiederzuverwenden.

Diese Aufnahme der empirischen Befunde aendert weder die produktive
Semantik noch Parser, LSP, Transport, package.json oder die getrennt
gehaltenen HTTP-Server-Quellen. Der Release-Stand wird nicht stillschweigend
korrigiert. Die einzelnen OPEN-Faelle sind als Arbeitsgrundlage fuer die
naechsten Korrekturen gedacht, nicht als dauerhafte Sollabweichungen.


### REF-Korrekturen nach V0.5.2 (Runde 11, Paket 01)

TEST11/O00-O05/O12 bestaetigen die Ablehnung von CHAR-Literalen an
schreibbare `REF STRUCT[]`-Wertparameter (M30) bei unterschiedlichen
Literaltexten, Laengen und Prozedurruempfen. Die aeltere, nicht durch ein
passendes Listing belegte Beobachtung in Regression24/Reg10 wird dadurch
als Grundlage der produktiven Regel abgeloest. Der historische Quelltext
bleibt erhalten. Die gemeinsame Aktualparameterpruefung meldet
`semantic.mutable-reference-to-character-literal` jetzt als Fehler und
liefert `false` fuer den unzulaessigen Transfer, auch bei einer
stummen Operator-Kandidatenpruefung. Der Diagnosecode bleibt stabil.
M29/TEST11/O06 bestaetigen weiterhin die Ausnahme fuer `REF INV STRUCT[]`
per value. Typgebundene REF-Parameter, REF IDENT, CHAR-Ausdruecke und die
Adressierbarkeit bei Zuweisung/RETURN werden nicht erweitert. Die Regel
wirkt durch die vorhandene gemeinsame Pruefung auch auf ENTRY, REF PROC
und Operatorparameter; die zusaetzlichen Aufrufformen sind fachlich
konsistente LSP-Regressionen, keine neuen Originalmessungen.

TEST11/O07-O09/O11 bestaetigen die bestehende Ergebnistyppruefung fuer
TYPE-Aliase, SPC ENTRY und REF PROC. Der OPERATOR-Zweig verwendet nun
ebenfalls `resolveProcedureResultType()` statt der ungeprueften
Typaufloesung. `REF INV` als Ergebnistyp wird am INV bzw. Alias-Namen
beanstandet; ungueltige Ergebnisse bleiben unbekannt, der Rumpf wird
weiter analysiert. TEST11/O10 belegt den primaeren Fehler im Kopf,
aber kombiniert REF INV mit einem monadischen Operator. Die Anwendung
dieser einheitlichen Regel auch auf dyadische Operatoren ist eine
bewusste Verallgemeinerung, die noch durch eine separate Originalprobe
abzusichern ist. REF INV als Variablen- oder Parametertyp bleibt gueltig.

Die sieben Literalfaelle und der primaere Kopf-Fehler von TEST11/O10
stimmen jetzt in Fehlerzeile und LSP-Diagnoseerwartung mit den Befunden
ueberein; alle 13 TEST11-Proben werden ohne OPEN-Erwartung getestet.
Bei abgebrochenen Uebersetzungen werden weiterhin keine kuenstlichen
Folgefehler erzeugt. M30 ist ebenfalls keine offene Abweichung mehr.
Die 14 OPEN-Faelle in OPERATOR11 bleiben unangetastet. Alle Originalquellen
und Listings bleiben byteidentisch. Die Operator-Auswahlregeln, AST,
Transport, LSP und package.json werden nicht geaendert. Das getrennte
Referenzprojekt HTTPSERV.P liefert vor und nach dieser Korrektur dieselben
Diagnosen (0 Fehler, 204 Warnungen).


### Kanonische Operatorschluessel (Runde 11, Paket 02)

OPERATOR11/O29 und O30 bestaetigen, dass die Schreibweisen `/=` und `NE`
bei einer Operatoranwendung dieselbe symbolische Deklaration erreichen.
`visibleOperatorOverloads()` verwendet deshalb einen kanonischen
semantischen Lookup-Schluessel fuer Vergleichsoperatoren. Die Abbildung
ist lokal im OperatorDeclarationIndex gekapselt: EQ -> ==, NE -> /=,
LT -> <, LE -> <=, GT -> >, GE -> >=. Die fuenf weiteren Vergleichsaliasse
folgen der bereits bestehenden Standardoperatorsemantik; ihre Anwendung
auf benutzerdefinierte Operatoren ist eine konsistente Verallgemeinerung,
noch nicht durch eigene RTOS-UH-Listings bestaetigt.

Der Schluessel wird ausschliesslich beim Kandidatenvergleich verwendet,
nicht als Deklarationsidentitaet. SourceValues behalten Originaltext und
Location; auch die Bindungen, Vorkommensgruppen, Scope- und Environment-
Reihenfolge sowie die Stelligkeit bleiben unveraendert. Das lexikalische
`canonicalOperator()` fuer Strukturklammern hat eine andere Verantwortung
und wird nicht erweitert. Keine Erweiterung der Deklarationsgrammatik um
Wortalternative, keine Gleichsetzung mit IS/ISNT, keine Aenderung der
Standardoperatorregeln oder der Ueberladungsrangfolge.

O30 ist jetzt ohne OPEN-Erwartung mit der Bindung an die einzige
Deklaration getestet. Die weiteren 13 OPEN-Faelle bleiben unveraendert.
Zusaetzliche Regressionen pruefen alle sechs Paare, originalen Quelltext,
getrennte Vorkommensgruppen und Vorrang intrinsischer Vergleiche. Hover,
Definition und References fuer NE und /= liefern auch nach dem Worker-
Transport dieselbe Deklaration; intrinsische NE-Anwendungen bleiben ohne
benutzerdefinierte Bindung. AST, Parser, Transportversionen und LSP-Code
werden nicht geaendert. Originalquellen und Listings bleiben erhalten.


### Temporaere IDENT-Operanden (Runde 11, Paket 03)

OPERATOR11/O20-O24 unterscheiden die Identifikation temporaerer
Ergebnisse bei Operatoren von der gewoehnlichen Aktualparameterpruefung.
O20 und O22 akzeptieren STRUCT- bzw. FIXED-Operatorergebnisse an INV IDENT;
O23 akzeptiert das STRUCT-Ergebnis einer direkt aufgerufenen Funktion.
O21 lehnt schreibbare IDENT-Operanden ab, O24 die Uebergabe des
Operatorergebnisses an einen gewoehnlichen PROC-IDENT-Formalparameter.

Die bisherige Ausnahme wird in der gemeinsamen Aktualparameterpruefung
von STRUCT auf skalare Werttypen (FIXED, FLOAT, BIT, CHAR, CLOCK, DUR)
und STRUCT erweitert. Die Anwendung auf andere skalare Ergebnistypen als
FIXED sowie auf skalare direkte Funktionsergebnisse ist eine konsistente,
noch nicht gesondert durch Originalproben abgesicherte Verallgemeinerung.
Der ExpressionTypeResolver merkt sich erfolgreich typisierte direkte
Funktionsaufrufe (ein Namenssegment, PROC/ENTRY-Symbol) in einer
analyselokalen WeakSet. Auch die implizite parameterlose Aufrufform wird
beruecksichtigt. Bestehende Operatorbindungen belegen die Herkunft eines
Operatorergebnisses. Klammerungen aendern diese Herkunft nicht. REF PROC-
Aufrufe und selektierte Funktionsergebnisse werden hier nicht erweitert.

Nur der OperatorOverloadResolver uebergibt das Herkunftspraedikat an die
stille Kandidatenpruefung und die endgueltige Pruefung der ausgewaehlten
Ueberladung. Die Ausnahme verlangt INV IDENT, einen nachgewiesenen
Ergebnisursprung und einen skalaren oder strukturierten Ergebnistyp.
Die anschliessende IDENT-Typkompatibilitaet bleibt zwingend. Insbesondere
werden weder temporaere REF-Werte, Literale, intrinsische Berechnungen
noch gewoehnliche Ausdruecke zu allgemein adressierbaren Objekten.
ObjectExpressionInfo, Zuweisung, REF-Transfers, normale PROC-/ENTRY-
Aufrufe, AST, LSP und Transport bleiben unveraendert. Die Rangfolge der
Ueberladungen wird nicht geaendert.

O22/O23 werden jetzt ohne OPEN-Erwartung mit eindeutigen Bindungen
(auch nach dem Worker-Transport) getestet. O20/O21/O24/O25 bleiben
Kontrollen. Weitere Regressionen pruefen geschachtelte Klammerung,
skalare Funktionsergebnisse, falsche Typen, schreibbare IDENT-Operanden,
PROC-IDENT-Parameter und REF-Ergebnisse. Es verbleiben 11 OPEN-Faelle
in OPERATOR11. Originalquellen und Listings bleiben byteidentisch.


### Unterstuetzte Operatordeklarationen (Runde 11, Paket 04)

OPERATOR11/O28 belegt die Ablehnung der Deklaration eines monadischen
Minusoperators; O31/O32 belegen die Ablehnung frei benannter dyadischer
und monadischer Operatoren (Not(yet)Implemented). Die Sprachreport-
Grammatik und die AST-Knoten bleiben erhalten. Die RTOS-UH-spezifische
Pruefung erfolgt im SemanticAnalyzer, nicht im Parser. Sie meldet
`semantic.unsupported-operator-declaration` am Operatornamen. Die
gewoehnliche Parameter- und Ergebnistypaufloesung, der eigene Scope und
Rumpfanalyse bleiben fuer die Editor-Recovery erhalten. Die beanstandete
Deklaration wird jedoch nicht in den OperatorDeclarationIndex und das
Environment eingefuehrt; folglich gibt es keine Bindung oder LSP-
Referenzgruppe fuer eine solche Ueberladung. Die Standardoperatoren
werden nicht eingeschraenkt.

Die Ablehnung frei benannter Operatoren wird aus O31/O32 auf beliebige
Bezeichner verallgemeinert. Die Ablehnung monadischer Symboloperatoren
bleibt dagegen auf das gemessene Minus beschraenkt. Insbesondere ist
TEST11/O10 (+ mit REF-INV-Ergebnis) kein isolierter Nachweis fuer die
Ablehnung des monadischen Plus. Andere monadische Symbole bleiben bis
zu Kontrollproben vorlaeufig zulaessig. Die interne Infrastruktur fuer
Stelligkeit 1 wird deshalb nicht entfernt.

O28/O31/O32 werden jetzt ohne OPEN-Erwartung getestet: primaere
Deklarationsdiagnose in Zeile 9, keine registrierte Ueberladung, keine
Anwendungsbindung. Die spaetere ungueltige Anwendung wird weiterhin
beanstandet (O28 Ausdruckstyp, O31/O32 Parserdiagnose in Zeile 15).
Bei abgebrochenen Originalcompilierungen wird nur die erste Fehlerzeile
verglichen; die weiteren LSP-Diagnosen werden separat exakt geprueft.
Die Original-Listings und Quellen bleiben unveraendert. Acht OPEN-Faelle
in OPERATOR11 verbleiben. AST, Parser, Transport und produktiver LSP
bleiben unveraendert.


### Typidentitaet und Ueberladungsentscheidung (Runde 11, Paket 05, Messvorbereitung)

Die acht noch offenen Abweichungen O06/O08/O13/O14/O16/O17/O33/O34
in OPERATOR11 werden nicht durch eine spekulative Rangregel behoben.
OPERATOR12 enthaelt 24 gezielte, noch nicht vermessene Kontrollproben
(P00-P23). Alle Proben sind reine Compileraufrufe mit CO=NO; sie werden
nicht ausgefuehrt. Original-Listings fehlen noch. Der Bestand von 149
vermessenen Originalproben und alle bisherigen Erwartungen bleiben
unveraendert. Die neuen Quellen liegen separat im Rundenverzeichnis
OPERATOR12; LSP-BASELINE.md beschreibt ausschliesslich den derzeitigen
LSP-Stand. Er ist keine Sollvorgabe fuer die spaetere Implementierung.

Die Fragestellungen sind voneinander getrennt:

- P00-P03: einzelne FIXED-Formale der Praezisionen 15, 31, 7 und 16;
  mehrere Aktualpraezisionen pro Probe, keine Konkurrenz und keine
  Resultattypwahl. Unterscheidung zwischen exakter Praezision,
  internen Typklassen und gewoehnlicher Wertkonversion.
- P04-P05: FIXED(7) und FIXED(15) mit verschiedenen Resultattypen und
  umgekehrter Deklarationsreihenfolge; je Aktualtyp sowohl Pair- als
  auch BIT-Zuweisung. Ergaenzt die vermessenen 15/31-Faelle O01-O08.
- P06-P07: exakt gleiche Operandensignaturen mit unterschiedlichen
  Resultaten; beide Zuweisungskontexte in beiden Deklarationsfolgen.
  Unterscheidung zwischen erster/letzter Deklaration, Mehrdeutigkeit
  und Ergebnis-Kontextwahl. O16 mit gleichen Resultaten erlaubt
  alleine keine Aussage ueber die Bindungsidentitaet.
- P08-P09: dieselbe Versuchsanordnung fuer skalare TYPE-Aliase,
  jeweils sowohl direktes FIXED(15) als auch Count als Aktualtyp.
- P10-P11: Alias-Kette und Alias im Formaltyp sowie eigenstaendig
  deklarierter STRUCT-Typ als Negativkontrolle; anonymer STRUCT-
  Formaltyp unabhaengig von FIXED-Konkurrenz (O09).
- P12-P15: identische Operandentypen und Resultate, nur IDENT/VALUE
  bzw. INV/writable unterscheiden sich; beide Deklarationsfolgen.
  Kontrollfall mit veraenderbarem Aktualobjekt, danach Literal bzw.
  INV-Objekt. Erst dadurch lassen sich Typklassengleichheit und die
  Reihenfolge von Auswahl und Transferpruefung trennen.
- P16-P17: beide IDENT/VALUE-Kandidaten anwendbar, unterschiedliche
  Resultate und beide Deklarationsfolgen; prueft Transfermodus als
  moegliches Auswahlkriterium.
- P18-P19: FLOAT-Praezision sowie CHAR- und BIT-Laengen ohne
  konkurrierende Kandidaten; keine Verallgemeinerung der FIXED-Regel
  auf andere Typfamilien ohne eigenen Befund.
- P20-P23: offene Kontrollfragen aus den vorherigen Paketen:
  dyadisches REF-INV-Ergebnis und schreibbare REF-Kontrolle,
  monadisches Plus ohne REF-Ergebnis und fuenf Vergleichsaliasse.

Bei mehreren Anwendungszeilen ist jede Fehlerposition auszuwerten,
auch wenn die Gesamtfehlerzahl gleich bleibt. Die beiden Resultattypen
Pair und BIT dienen als Auswahlzeugen; bei beiden akzeptierten oder
beiden verworfenen Zuweisungen darf keine Bindungsidentitaet allein aus
Fehlerzahlen abgeleitet werden. Abbrueche oder fruehe Headerfehler
muessen gesondert behandelt werden. Es werden keine Aussagen zum
Laufzeitverhalten getroffen.

Erst nach den Messungen ist zu entscheiden, ob der Resolver eine
operatorbezogene Typklassifikation, eine nominale Alias-Wurzel und/oder
eine Auswahl vor der Transferpruefung benoetigt. Die gemeinsame
PROC-Parameterpruefung und semanticTypeEquals() werden nicht vorab
veraendert. Standardoperatorvorrang, AST, Environment, SourceValues,
Bindungsindex, Transport und produktiver LSP bleiben in dieser
Messvorbereitung unveraendert. Der HTTP-Server bleibt getrennt.


### Symbolverwendungsanalyse – Typinformation und SIZEOF (Paket 01)

`SymbolAccessKind.TypeInformation` unterscheidet den Gebrauch statischer
Typ-/Objektinformation vom Lesen des gespeicherten Wertes. Die Eintraege
bleiben echte Referenzen im `SymbolUsageIndex`; `unused` bleibt falsch,
waehrend `read` und `written` ausschliesslich die bisherigen Wertzugriffe
zusammenfassen. Eine nur fuer SIZEOF verwendete, nicht initialisierte
Variable erhaelt keine Lese-/Schreibwarnung. Ein echter Schreibzugriff
ohne Wertlesen bleibt dagegen auch bei SIZEOF-Verwendungen warnbar.
Keine Adressflucht und keine Unsicherheit werden kuenstlich erzeugt.

Der `SymbolAccessClassifier` klassifiziert ausschliesslich bereits
gebundene Vorkommen. Bei der syntaktisch neutralen Form `SIZEOF(X)`
entscheidet der vorhandene semantische `monadicOperatorBindings`-Eintrag,
nicht der Name allein. Eine gleichnamige Benutzerprozedur oder ein Feld
behält seine bisherigen Zugriffsregeln. Die eindeutige monadische Form
`SIZEOF X` und geschlossene zusaetzliche Klammern werden ebenfalls
beruecksichtigt. Nur ein direktes Objekt ohne Selektoren/Argumente mit
aufgeloestem skalarem, STRUCT- oder konkretem ARRAY-Typ (auch TYPE-Alias)
qualifiziert sich. Parameterlose Funktionsaufrufe, REF, virtuelle Felder,
Indexausdruecke und sonstige Selektoren werden konservativ unveraendert
klassifiziert. Keine Klassifikation wird auf einen beliebigen Unterbaum
des SIZEOF-Operanden vererbt.

Der PEARL90-Sprachreport 2.2, Tabelle 6.4 (S. 59), beschreibt SIZEOF
als Ermittlung des Speicherbedarfs und unterscheidet auch dynamische
REF-CHAR-Groessen. Im getrennten HTTP-Server sind sechs STRUCT-Instanzen
explizit ausschliesslich fuer SIZEOF deklariert; ihre sechs falschen
ReadButNeverWritten-Warnungen entfallen. Ergebnis: 0 Fehler und 198
statt 204 Warnungen, keine weiteren Diagnoseaenderungen. Eine allgemeine
RTOS-UH-Vermessung der SIZEOF-Ergebnistypen und dynamischen Groessen
steht aus. Die Ausdruckstypauflösung, FIT, LWB/UPB, Referenzselektoren,
Ressourcenfelder und Compilerkonstanten werden hier nicht geaendert.

Der vorhandene SemanticGraph-Transport uebertraegt `SymbolAccess.kind`
direkt; es ist kein redundantes Zusammenfassungsfeld erforderlich. Wegen
des neuen Enum-Wertes steigt die SemanticGraph-Version von 4 auf 5 und
die umschliessende AnalysisResult-Version von 5 auf 6. AST-Version 4
bleibt unveraendert. Server und Worker sind gemeinsam neu zu bauen.
Tests sichern insbesondere die Unterscheidung von Wertzugriffen und
Metadaten sowie beide Transport-Roundtrips ab. Keine Kontrollflussanalyse.


### Symbolverwendungsanalyse – Dimensionsinformation und FIT (Paket 02)

`SymbolAccessKind.DimensionInformation` bezeichnet den Gebrauch von
Dimensionsgrenzen oder Laengeninformation, nicht den Zugriff auf
Elementwerte. Wie TypeInformation ist dies eine echte Verwendung und
wird im `accesses`-Array transportiert, ohne `read`, `written`,
`addressTaken` oder `uncertain` zu setzen. Die Warnungsentscheidung
bleibt unveraendert. Ein Wertschreibzugriff ohne spaeteres Wertlesen
bleibt auch bei vorhandenen Dimensionsverwendungen warnbar; die
Analyse trifft keine Aussage ueber die Ausfuehrungsreihenfolge.

Der PEARL90-Sprachreport 2.2 beschreibt in Tabelle 6.4 (S. 59) die
monadischen Feldgrenzen sowie UPB fuer CHAR, in Tabelle 6.5 (S. 60)
FIT als Praezisionskonversion und in Tabelle 6.9 (S. 63) die dyadischen
Feldgrenzen. Der Classifier verwendet die bestehende Ausdruckstypauflösung:
- Bei FIT wird nur das direkte numerische Objekt rechts als TypeInformation
  klassifiziert; links bleibt die bisherige Wertverwendung erhalten.
- Bei LWB/UPB wird das direkte konkrete oder virtuelle Feld als
  DimensionInformation klassifiziert. Die linke Seite der dyadischen
  Form bestimmt die Dimension und bleibt ein Wertzugriff. Bei virtuellen
  Feldern kann die Grenze zur Laufzeit aus dem Felddeskriptor stammen;
  dessen Gebrauch ist kein Lesen des gespeicherten Elementwertes.
- Monadisches UPB auf direktem CHAR mit bekannter Laenge verwendet
  DimensionInformation. Keine Erweiterung der Ausdruckstypregeln.

`metadataAccess()` vereinigt die bisherige SIZEOF-Erkennung mit diesen
weiteren Metadatenoperatoren. FIT und LWB/UPB setzen eine erfolgreich
aufgeloeste Anwendung voraus. Bei der mehrdeutigen Klammerform von
LWB/UPB bleibt der semantische `monadicOperatorBindings`-Eintrag
entscheidend. Geschlossene zusaetzliche Klammern um den direkten
Objektoperanden werden transparent behandelt. Die bisherigen
SIZEOF-Regeln aus Paket 01 bleiben inhaltlich erhalten. REF-Objekte,
Selektoren, indizierte Operanden, Funktionsergebnisse, komplexe
Operanden und ungueltige Anwendungen werden nicht pauschal als
Metadaten klassifiziert; insbesondere bleiben Indexausdruecke und
potentiell notwendige Zeigerwertzugriffe erhalten. Die genauere
Klassifikation solcher Selektoren ist eine separate Aufgabe.

Die Typ- und Dimensionsregeln werden aus dem Sprachreport und der
vorhandenen Ausdruckssemantik abgeleitet; gesonderte RTOS-UH-Proben zum
Laufzeitverhalten sind nicht vorhanden. Keine Aenderung an Parser,
Ausdruckstypen, Symbolidentitaeten oder Operatorueberladungen. Tests
pruefen beide Operandenpositionen, direkte virtuelle Felder, echte
Lese-/Schreibzugriffe, gleichnamige Benutzerfunktionen, ungueltige
Dimensionen sowie den SemanticGraph- und AnalysisResult-Roundtrip.
Der getrennte HTTP-Server ergibt weiterhin 0 Fehler und 198 Warnungen;
auch Meldungen und Quelltextpositionen sind unveraendert.

Wegen des neuen Enum-Werts steigt die SemanticGraph-Version von 5 auf 6
und die AnalysisResult-Version von 6 auf 7. AST-Version 4 bleibt
unveraendert. Server und Worker sind gemeinsam neu zu bauen.


### Symbolverwendungsanalyse – REF-Grenzen und implizite Dereferenzierung (Paket 03)

Nach RTOS-UH-Handbuch, Abschnitt 5.6.2.3 (S. 324), wird ein
Zeiger vor einem Selektor auch auf der linken Seite dereferenziert;
weitere REF-Komponenten koennen weitere Objektgrenzen erzeugen.
Abschnitte 5.6.2.5/6 (S. 325) unterscheiden CONT und die Uebergabe
von Zeigerwert bzw. Zeigervariable. Die Verwendungsanalyse muss den
Gebrauch des gespeicherten Zeigerwertes vom Zugriff auf das Zielobjekt
unterscheiden. Sie aendert keine Ausdrucks-, Transfer- oder INV-Regel.

Die bereits fuer die effektive Objektprotektion verwendete gemeinsame
Funktion `classifyBoundNameExpressionInfo()` in `expressionObject.ts`
liefert zusaetzlich die `dereferencedIdentifiers`: SourceValues der
REF-Objekte, deren Wert vor einem Punktselektor oder einer Klammerselektion
verwendet wird. Die bestehenden Kategorien und Schutzattribute bleiben
unveraendert. Kein neuer Selektorresolver, keine neue Namensaufloesung.
Der `SymbolAccessClassifier` verwendet diesen Herkunftsnachweis nur bei
Namen mit vorhandenem aufgeloestem Ausdruckstyp. Eine REF-Grenze ab dem
betreffenden Namenssegment bedeutet Read fuer dieses Vorkommen bzw.
seinen besitzenden Aggregatpraefix, auch bei einem Schreibzugriff oder
einer Adressbildung auf dem durch die Referenz erreichten Objekt.
Eine direkte REF-Zuweisung (auch an eine Feld-/STRUCT-Komponente) bleibt
Write. CONT auf der linken Seite bleibt Read. Indexausdruecke werden
weiterhin eigenstaendig klassifiziert; eine Klassifikation wird nicht
auf beliebige Unterausdruecke vererbt.

Bei bekannten PROC-/ENTRY-Formalen und Funktionsaufrufen unterscheiden
wir den aufgeloesten Typ des selektierten Aktualobjektes vom Typ des
Basissymbols. Nicht-REF IDENT mit typisiertem REF-Aktualoperand liest den
Zeigerwert; REF IDENT identifiziert die Zeigervariable (Address).
REF per value liest den Zeigerwert eines selektierten REF-Objektes,
verwendet sonst die Adresse eines Objektes. Die vorhandene Sonderregel
fuer einen blossen Prozedurnamen im REF-PROC-Kontext bleibt bestehen.
Die bestehende PROC-RETURN-Klassifikation verwendet ebenfalls den
selektierten Typ. Geschlossene Ausdrucksklammern werden fuer die
Kontextklassifikation transparent behandelt. TAKE, READ, GET und
CONVERT TO mit typisiertem REF-Ziel lesen dessen Zeigerwert statt die
Zeigervariable zu beschreiben. Die Regeln fuer die Uebertragung selbst
bleiben bei den vorhandenen Validatoren. Nicht unterstuetzte E/A-Segmente,
RST, S-Format und Builtin-Sonderfaelle werden nicht neu semantisch definiert.

Die Analyse bleibt deklarationsbezogen und konservativ fuer Aggregatwerte.
Sie verfolgt weder Aliasbeziehungen noch konkrete Zieladressen oder
Ausfuehrungspfade; insbesondere wird kein Write auf eine nur vermutete
Zieldeklaration erzeugt. Die bisherigen Einschraenkungen der Metadatenregeln
bei REF, virtuellen Groessen und komplexen Operanden bleiben erhalten.
Die Nutzung der Operatorbindings fuer Formalparametereigenschaften ist
Gegenstand von Paket 05. Keine neuen Zugriffskategorien, keine Aenderung
am SymbolUsageIndex, an Warnungsregeln oder Transportversionen.

Sechs neue Tests pruefen CHAR-/STRUCT-/Feldselektoren, TYPE-Aliase,
REF-Komponenten und REF-Feldelemente, REF-Transfers, IDENT/REF IDENT,
E/A und REF-RETURN sowie die Warnung fuer einen nur dereferenzierten,
niemals beschriebenen Zeiger. Ein SemanticGraph-Roundtrip prueft die
klassifizierten Vorkommen. Der getrennte HTTP-Server ergibt 0 Fehler und
196 statt 198 Warnungen: die falschen WrittenButNeverRead-Warnungen fuer
pDest (HTTPSERV.P, Zeile 2061) und den lokalen ActUser (Zeile 3429) entfallen,
keine anderen Diagnoseaenderungen. Die Regeln beruhen auf dem Handbuch und
bereits vorhandener Semantik; keine neuen Originalcompiler-/Laufzeitproben.


### Symbolverwendungsanalyse – Ressourcenfelder (Paket 04)

SEMA, BOLT, DATION, INTERRUPT, TASK und PROC sind bereits von den
gewoehnlichen ReadButNeverWritten-/WrittenButNeverRead-Warnungen
in `UnusedSymbolAnalyzer.isAccessDiagnosticCandidate()` ausgenommen.
Die bestehende Regel wird auf Felder solcher Ressourcen erweitert:
Named-Typen und Array-/VirtualArray-Ebenen werden bis zum Elementtyp
verfolgt, auch bei TYPE-Aliasen an unterschiedlichen Ebenen. Der
vorhandene Zyklenschutz fuer Named-Typen bleibt erhalten. Unaufgeloeste
Typen bleiben von den einseitigen Zugriffswarnungen ausgenommen.
REF- und STRUCT-Grenzen werden bewusst nicht ueberschritten: eine
Referenzvariable speichert einen gewoehnlichen Wert und ein gemischtes
Aggregat kann neben Ressourcen auch gewoehnliche Daten enthalten.
Es wird keine neue Ressourcenfeld-Grammatik eingefuehrt; die Regel
verallgemeinert ausschliesslich die bereits vorhandene Diagnosepolitik
auf vorhandene semantische Feldtypen.

Die Ermittlung und Speicherung der SymbolAccess-Vorkommen bleibt
unveraendert. Auch die UnusedSymbol-Warnung fuer tatsaechlich nie
verwendete Ressourcenfelder sowie die eigenstaendigen Synchronisations-
und Deklarationsdiagnosen bleiben erhalten. Keine Aenderung am
SymbolAccessClassifier, SymbolUsageIndex oder Transport.

Drei Regressionstests pruefen benutzte skalare und indizierte SEMA/BOLT,
unbenutzte Ressourcenfelder und die Negativfaelle fuer gewoehnliche
Felder mit TYPE-Alias, REF-Felder und gemischte STRUCT-Felder. Der
getrennte HTTP-Server ergibt 0 Fehler und 195 statt 196 Warnungen:
nur ReadButNeverWritten fuer GLB_FILE_WAIT (HTTPSERV.P) entfaellt.
Keine neuen Originalcompiler- oder Laufzeitproben. Die Erweiterung auf
alle bereits ausgenommenen Ressourcentypen und VirtualArray ist eine
bewusste, rein diagnosebezogene Verallgemeinerung.


### Symbolverwendungsanalyse – Operatoroperanden (Paket 05)

Der SymbolAccessClassifier verwendet fuer unmittelbar uebergebene
Operanden einer gebundenen monadischen oder dyadischen Operatoranwendung
jetzt die Formalparametereigenschaften aus `SemanticContext.operators`.
`operatorFormal()` ordnet den Operand anhand seiner AST-Position dem
Formalparameter zu; die Deklarationsidentitaet stammt ausschliesslich aus
OperatorBindingIndex.bindings und declarations. Geschlossene Klammern
bleiben transparent. Es erfolgt weder eine Kandidatensuche noch eine
erneute Typ- oder Operatoraufloesung.

Die vorhandene gemeinsame Methode `formalAccess()` fuer PROC/ENTRY- und
REF-PROC-Aufrufe wird unveraendert verwendet. Gewoehnliche Werte werden
gelesen; IDENT (auch INV IDENT) wird konservativ als Address klassifiziert,
REF per value liest einen vorhandenen Zeiger oder verwendet die Adresse
des Aktualobjektes. Nicht-REF IDENT mit typisiertem REF-Aktualoperand liest
den Zeiger; REF IDENT identifiziert die Referenzvariable selbst.
Bereits durch Selektoren konsumierte REF-Grenzen haben wie in Paket 03
Vorrang. Nur der unmittelbare Operand wird klassifiziert, nicht die
untergeordneten Indexausdruecke oder sonstigen Berechnungen. Intrinsische
und nicht gebundene Operatoren behalten ihre bisherige Klassifikation;
insbesondere werden keine Eigenschaften verworfener Kandidaten uebernommen.
Auch die Metadatenregeln fuer intrinsische Operatoren bleiben erhalten.

Address bedeutet wie bei gewoehnlichen Aufrufen keine Vorhersage eines
konkreten Lese- oder Schreibeffekts des Rumpfes. Keine interprozedurale
Datenflussanalyse, keine Aenderung der Operatorrangfolge, keine neuen
Zugriffskategorien oder Transportversionen. REF-RETURN innerhalb von
Operatoren ist nicht Teil dieser operandbezogenen Erweiterung. Die noch
nicht durch Originalproben abgesicherten monadischen Symboloperatoren
werden nur entsprechend den bereits vorhandenen Bindungen behandelt.

Vier neue Tests pruefen unterschiedliche ueberladene IDENT-/Wertparameter,
Vergleichsaliasse, REF per value/IDENT, Selektoren und Indizes, intrinsische
und mehrdeutige Anwendungen, monadische Bindung sowie einen
SemanticGraph-Roundtrip. Am getrennten HTTP-Server bleiben 0 Fehler und
195 Warnungen mit identischen Meldungen und Positionen erhalten.


### Symbolverwendungsanalyse – Compilerkonstanten und Existenz (Paket 06)

`SymbolAccessKind.CompilerConstantValue` und `SymbolAccessKind.Existence`
trennen die compilerinterne Verwendung benannter Konstanten von einem
Lesezugriff zur Laufzeit. Beide sind echte Symbolverwendungen und werden
in `SymbolUsage.accesses` mit der vorhandenen Referenzidentitaet erfasst;
sie setzen weder `read` noch `written`, `addressTaken` oder `uncertain`.
Die bestehende UnusedSymbol-Entscheidung anhand der gebundenen Referenzen
und die Regeln fuer einseitige Wertzugriffe bleiben unveraendert.

Der SymbolAccessClassifier unterscheidet ausschliesslich anhand der
bereits aufgeloesten Referenzen:

- CompilerConstantExistence (#IFDEF, #IFUDEF): Existence, auch wenn die
  Existenz der Konstanten zur Auswahl des ELSE-Zweigs fuehrt.
- CompilerCommentSwitch (!:Name): CompilerConstantValue, auch bei einer
  ausgewerteten Konstanten mit Wert null und damit inaktivem Kommentar.
- Read innerhalb eines CompilerConstantExpressionNode: CompilerConstantValue
  fuer die arithmetischen Ausdruecke von #IF und internem #DEFINE. Die
  AST-Elternkette erkennt den gemeinsamen syntaktischen Kontext, auch bei
  geklammerten Ausdruecken; kein erneuter Namenslookup und keine Auswertung.

Der vorhandene SymbolReferenceCollector und SymbolReferenceResolver
bestimmen weiterhin, welche Referenzen existieren und gebunden sind.
Nicht ausgewertete Bedingungen/Schalter in inaktiven Bereichen erzeugen
keine neuen Verwendungen. Ein fehlender oder nichtkonstanter Name bei
#IFDEF/#IFUDEF wird nicht kuenstlich an ein Symbol gebunden. Externe Makros
und ihre eigenstaendige Verwendungsanalyse bleiben unberuehrt. Gewoehnliche
PEARL-Konstantenausdruecke in Typen, Dimensionen und INIT sowie Verwendungen
in Laufzeitausdruecken behalten ihre bisherige Klassifikation; deren
allgemeine Unterscheidung ist nicht Teil dieses direktivenbezogenen Pakets.

Die beiden neuen Enum-Werte werden im vorhandenen SemanticGraph-Transport
uebertragen; dessen Version steigt von 6 auf 7, die AnalysisResult-Version
von 7 auf 8. AST-Transport und Referenzmodell bleiben unveraendert.
Zwei neue Validator-Tests und die erweiterte bestehende Schalterprobe
pruefen #IF/#DEFINE, Existenzpruefungen, nicht ausgewertete Bereiche,
fehlende/nichtkonstante Namen, deaktivierte Schalter mit Nullwert,
parallel vorhandene Laufzeitzugriffe sowie Identitaet der Referenzen im
AnalysisResult-Roundtrip. Am getrennten HTTP-Server bleiben 0 Fehler und
195 Warnungen mit identischen Meldungen und Positionen erhalten.
Keine neuen Originalcompiler- oder Laufzeitproben; keine Aenderung der
Compilerbedingungsauswertung oder des Sprachumfangs.

### Symbolverwendungsanalyse – Abschluss der Warnungsanalyse (Paket 07)

Die sieben Arbeitspakete erweitern bzw. korrigieren die Verwendungsdaten,
aber aendern nicht die grundlegende Diagnosepolitik. Der getrennte
HTTP-Server dient ausschliesslich als Referenz fuer den Validator. Die
Bestandsaufnahme betrifft das Hauptmodul mit seinen Includes in der
aktiven PowerPC-Konfiguration (READINI=1, IEP_SOCKET=1, SICOPWD=1,
SICOLOG=1, MAXILOG=MINILOG=0). Andere Konfigurationen und die projektweite
LSP-Diagnoseveroeffentlichung sind nicht mit diesem Einzelresultat
gleichzusetzen. Der HTTP-Quelltext wird nicht ins Repository uebernommen.

Der Vergleich mit dem Ausgangsstand ergibt 0 Fehler und 195 statt 204
Warnungen: sechs entfallen durch SIZEOF (Paket 01), zwei durch die
REF-Grenzen (Paket 03), eine durch Ressourcenfelder (Paket 04).
Die verbleibenden Warnungen verteilen sich auf:

- 145 UnusedSymbol (82 im Hauptmodul, 63 in Includes): 108 Datenobjekte
  (68 INV, 40 nicht INV), 25 IDENT- und 5 Wertparameter, 4 PROC, 2 TYPE,
  1 Label. Alle sind konkreten SymbolUsage-Deklarationen zugeordnet.
- 14 WrittenButNeverRead, keine ReadButNeverWritten. Sechs dieser
  Variablen werden in der aktiven Konfiguration beschrieben und nur in
  anderen Compilerzweigen gelesen; eine weitere wird im INI-Zweig
  beschrieben, im alternativen FRM-Zweig dagegen gelesen. Sieben weitere
  betreffen nicht weiterverwendete Zuweisungen (davon fuenf ignorierte
  Funktionsrueckgaben). Die zugeordneten gebundenen Vorkommen bestaetigen
  jeweils Write ohne Read, Address oder Unknown. Dies ist ein Befund
  ueber die aktive Uebersetzungseinheit, keine Aussage ueber jeden
  Laufzeitpfad oder alle denkbaren Konfigurationen.
- 16 ueberfluessige Semikolons, 13 moegliche CHAR-Kuerzungen,
  6 INV-Schutzverluste und 1 ALT-Ueberschneidung. Diese Diagnosen gehoeren
  nicht zur Symbolverwendungsanalyse; keine Aenderung ihrer Regeln.

Keine pauschale Ausnahme fuer Includes, unbenutzte Formalparameter,
INV-Konstanten, Variablennamen wie Dummy oder deaktivierte Loggingzweige.
Die bestehende kontextuebergreifende Unused-Reduktion (Abschnitt 0.3.6)
bleibt eine Aufgabe des DiagnosticPublicationManager; sie setzt einen
Verwendungsnachweis in einem anderen gueltigen committed Kontext voraus.
Eine Konfiguration, in der ein Vorkommen lediglich lexikalisch vorhanden
ist, ist noch kein semantischer Verwendungsnachweis. Einseitige
Wertzugriffswarnungen werden nicht kontextuebergreifend unterdrueckt.

Ein neuer Validator-Regressionstest analysiert dieselbe synthetische
Uebersetzungseinheit mit deaktiviertem und aktiviertem internen
Logging-Schalter. Er prueft den Wechsel von Write zu Write+Read, den
Wegfall der zugehoerigen einseitigen Warnung und Unused-Warnung, eine
unveraendert berechtigte Schreibwarnung und die CompilerConstantValue-
Verwendung des Schalters. Kein produktiver Code und kein Transportformat
werden in diesem Abschlusspaket geaendert. Keine neuen Originalcompiler-
oder Laufzeitproben. Offene Aufgaben wie allgemeine PEARL-
Konstantenausdruecke, komplexe Metadatenoperanden, REF-RETURN in
Operatorruempfen sowie interprozedurale Effekte und Kontrollfluss sind
nicht als durch diese Runde geloest anzusehen.

# V0.5.4 – LSP-Navigationsinfrastruktur (Paket 01: Bestandsaufnahme)

Ausgangspunkt ist der rekonstruierte Quellstand nach V0.5.3 und dessen
Symbolverwendungsanalyse. Die noch ausstehenden Originalcompilerproben
OPERATOR12 betreffen die Ueberladungsentscheidung, nicht die hier
beschriebene Verwendung bereits abgeschlossener semantischer Bindungen.
Dieses Paket legt einen Arbeitsplan fest; es implementiert keine neuen
Provider und aendert keine bestehenden Laufzeit- oder Diagnoseentscheidungen.

## Vorhandene Infrastruktur

- `DocumentRegistry.getAnalysisResultForSource()` waehlt die gueltige
  Analyse der Uebersetzungseinheit zum Dokumentstand. Fuer Includes gilt
  die bestehende Auswahl eines eindeutigen Kontexts. `getSourceLookupPosition()`
  uebernimmt bei wiederholten Includes expandedSpan und occurrenceSource.
  Kein Provider darf stattdessen einen beliebigen Parent-Kontext waehlen.
- `SymbolOccurrenceIndex` gruppiert Deklarationen und Referenzen nach
  semantischer SourceValue-Identitaet, einschliesslich lokaler SPC/PROC-
  Beziehungen. `OperatorBindingIndex` besitzt entsprechende Gruppen fuer
  die tatsaechlich ausgewaehlten Ueberladungen. `MacroOccurrenceIndex`
  bleibt eine separate Praeprozessorstruktur mit eigener Identitaet.
- `SymbolUsageIndex.lookupAccess()` liefert die Zugriffskategorie des
  einzelnen gebundenen SourceValue. Zusammenfassende read/written-Flags
  sind keine Klassifikation eines einzelnen Vorkommens. Die Daten sind
  bereits transportierbar.
- `findReferences()` waehlt heute eine Vorkommensgruppe durch physische
  Positionssuche mit optionaler Include-Eingrenzung. Es verwirft mehrdeutige
  Gruppen, verwendet Identifier-End- und Operator-End-Fallback und bildet
  erst danach die Ergebnisse auf physische Locations ab. Makros werden
  vorher separat in `findMacroReferences()` behandelt. `lookupDefinitionTarget()`
  benutzt dagegen den AST und weitere Praeprozessorinformationen; Definition
  und Find References haben unterschiedliche fachliche Rueckgaben.
- `mapLspLocation()` bildet Compiler-Locations auf Originalquellen ab.
  Die bestehende read-only Kontextbestimmung fuer Definitionsnavigation
  und die explizite Aktivierung durch den Client bleiben erhalten; keine
  automatische Kontextumschaltung durch Highlights oder Hierarchieabfragen.
- `CallSignatureIndex` und `CallSignatureHelpIndex` in `Analysis` stellen
  Signaturen und Argumentlisten fuer Hover und Signature Help bereit.
  Sie sind keine vollstaendige Liste ausgefuehrter Aufrufe: Signaturen
  existieren auch an Deklarationen und REF-PROC-Typen; Aufrufe parameterloser
  Funktionen koennen ohne Klammerliste vorliegen.
- `SemanticContext.bindings`, `SymbolReferenceResolutionIndex` und die
  Operatorbindungen enthalten die vorhandenen Namens- und Typentscheidungen.
  `SymbolReferenceKind.Call` wird fuer das CALL-Statement gesammelt; ein
  Ausdrucksfunktionsaufruf hat nicht notwendigerweise diese syntaktische Rolle.
  Ein gebundener Prozedurname kann ausserdem eine Adressverwendung sein.

## Paket 02 – Document Highlights (Entwurfsregeln)

Die Auswahl der semantischen Vorkommensgruppe soll aus der bestehenden
References-Implementierung als wiederverwendbarer read-only Lookup
extrahiert werden. Dabei sind kein Treffer, eindeutiger Treffer und
Mehrdeutigkeit zu unterscheiden. Makropraezedenz, physische und lexikalische
Include-Herkunft, halboffene Spans und die bisherigen Cursor-Fallbacks sind
zu erhalten. Der Definition-Lookup bleibt fachlich getrennt; keine globale
Navigationsabstraktion allein aus aehnlichen Codezeilen ableiten.

Document Highlights sind die auf das angefragte physische Dokument
beschraenkte Projektion der ausgewaehlten Gruppe. Bei wiederholten Includes
muss die ausgewaehlte Ausfuehrung die Interpretation des Dokuments bestimmen;
mehrdeutige oder inaktive Vorkommen nicht durch textgleiche Namen ersetzen.
Die LSP-Zugriffsart wird aus der einzelnen Compilerzugriffskategorie gebildet:
Read -> Read, Write -> Write, alle uebrigen Kategorien sowie Deklarationen
-> Text. Adressuebergabe ist weder ein nachgewiesener Lese- noch ein
nachgewiesener Schreibzugriff. Makros und Operatorzeichen erhalten Text.
Bei kollidierenden abgebildeten Bereichen mit unterschiedlicher Zugriffsmode
ist eine neutrale Darstellung statt einer geratenen Wertzugriffsart vorgesehen.
Keine neue Typ- oder Symbolaufloesung, kein neuer Compilerpass und zunaechst
kein neues Transportformat erforderlich. Tests fuer lokale/transportierte
Analysen, SPC/PROC, Schattenbildung, Operatorueberladungen, Macro-Praezedenz,
Cursorgrenzen, Metadatenzugriffe und wiederholte Includes.

## Pakete 03–04 – Semantisches Aufrufmodell und Aufrufindex (Entwurf)

Aufrufbeziehungen sind ein eigenstaendiges Compilerergebnis, keine Teilmenge
von Find References, die ausschliesslich anhand des Namens gefiltert wird.
Tatsaechliche Aufrufentscheidungen sollen dort erfasst werden, wo die
Semantik zwischen CALL, Funktionsauswertung, Feldzugriff, REF-Transfer,
Builtin und Operatoranwendung unterscheidet. Bezugspunkte sind
`SemanticAnalyzer.analyzeCallStatement()`, `ExpressionTypeResolver.name()`
(einschliesslich parameterloser Funktionsaufrufe und REF-PROC-Selektoren)
und die erfolgreich ausgewaehlten Bindungen des `OperatorOverloadResolver`.
Erneute Typaufloesung oder eine zweite Overload-Auswahl sind ausgeschlossen.
Mehrfache Typabfragen derselben Aufrufstelle duerfen nicht mehrere Kanten
produzieren. Die Semantik fuer ungueltige Argumente und unvollstaendige
Ausdruecke ist in Paket 03 explizit festzulegen: bekanntes Ziel ist nicht
gleichbedeutend mit einem gueltigen, zur Laufzeit ausgefuehrten Aufruf.

Vorgesehen sind Aufruferidentitaet, Aufrufstellen-SourceValue, Aufrufart und
Zielidentitaet bzw. ein ausdruecklich indirektes/unaufgeloestes Ziel. Die
Identitaeten fuer PROC/SPC und Operatoren bleiben die bereits etablierten
Deklarations-SourceValues. Der naechste umgebende ausfuehrbare Rumpf (PROC,
OPERATOR, TASK) ist der Aufrufer; verschachtelte BLOCK- oder REPEAT-Knoten
sind keine eigenen Aufrufer. TASK-Aktivierung und Runtime-Einstiege sind
keine gewoehnlichen Prozeduraufrufe. Builtins und indirekte REF-PROC-Aufrufe
werden nicht als statische Kanten zu erfundenen Benutzerruempfen dargestellt.
Eine Initialisierung einer REF-PROC-Variablen beweist nicht ihr Ziel bei
einem spaeteren dynamischen Aufruf. Keine Zeigeranalyse, kein GLOBAL-Linker,
keine kontextuebergreifende Namensheuristik, keine Kontrollflussanalyse.
SPC ohne lokale Definition kann als statisch gebundene externe Schnittstelle
modelliert werden, nicht als bekannter externer Prozedurrumpf.

Der Aufrufindex soll die abgeschlossenen Aufrufstellen fuer eingehende und
ausgehende Abfragen gruppieren. Kein LSP-Typ, kein Scope/Environment und
kein lebendes OperatorOverload-Objekt im publizierten Index. Die konkrete
Datenform sowie der Ort im SemanticContext/Analysis werden in Paket 03
festgelegt, einschliesslich der Transportentscheidung in Paket 06.

## Pakete 05–07 – Hierarchie, Transport und Erprobung (Entwurf)

Call Hierarchy projiziert direkte eingehende und ausgehende Beziehungen;
Rekursion bleibt eine normale Kante, kein rekursiv expandierter Compilergraph.
Die Prepare-Abfrage und Folgeabfragen muessen dieselbe Uebersetzungseinheit,
Include-Ausfuehrung und einen gueltigen Analysestand adressieren. Ein
serialisierbarer Item-Schluessel ist an die Analyse zu binden; Name und
physischer Offset allein sind keine stabile semantische Identitaet.
Veraltete oder mehrdeutige Items nicht auf eine gleichnamige neue Deklaration
umdeuten. Folgeabfragen duerfen nicht still den aktuell im Editor gewaehlten
Include-Kontext uebernehmen, wenn das Item aus einem anderen stammt.

Physische Grenzen sind gesondert zu behandeln: Der Caller kann in einer
Datei deklariert sein, seine Aufrufstelle aber in einer im Rumpf ausgefuehrten
Includedatei liegen. Die LSP-FromRanges duerfen nicht unter der falschen
Caller-URI ausgegeben werden. Paket 05 muss dafuer eine dokumentierte
Darstellungsentscheidung treffen; die semantische Kante bleibt erhalten.
Ebenso sind Deklarations- und Gesamtrumpfbereiche nur in einer konsistenten
physischen Quelle abzubilden.

Worker-Transport: Der jetzige Stand ist AST-Graph 4, SemanticGraph 7,
AnalysisResult 8. Neue transportierte Aufrufdaten erfordern Roundtrip-
Tests, Erhaltung der SourceValue-Identitaet, Pruefung der Kontextkopien und
passende Versionsaenderungen. Falls nur ein abgeleiteter Index aus bereits
transportierten Aufrufinformationen aufgebaut wird, ist kein redundanter
Wire-Index notwendig. Die vorhandenen Provider-Paritaetstests sind um die
neuen Funktionen zu erweitern. Der HTTP-Server bleibt getrennt; Ziel sind
unveraenderte Diagnosen (0 Fehler / 195 Warnungen in der zuletzt gemessenen
Hauptmodulkonfiguration) und korrekte Navigation fuer konkrete Aufrufstellen.
Die 149 Originalproben bleiben unveraendert. Keine Aenderung der package.json
oder der Transportversionen in Paket 01.

## Paket 02 – Document Highlights (implementiert)

`lsp/occurrenceGroupLookup.ts` extrahiert aus `findReferences()` den
bisherigen gemeinsamen Cursor-Lookup fuer Symbol- und Operatorgruppen.
Ein eindeutiger Treffer, kein Treffer und Mehrdeutigkeit bleiben
unterscheidbar. Find References behaelt seine bisherige globale Projektion
innerhalb der ausgewaehlten Uebersetzungseinheit, seine Traces und seine
Cursor-Fallbacks. `lookupMacroOccurrence()` extrahiert analog die bisherige
Makroauswahl aus `findMacroReferences()`; die Makropraezedenz bleibt erhalten.

`lsp/createDocumentHighlights.ts` projiziert die ausgewaehlte Gruppe auf das
angefragte physische Dokument. `documentHighlightsForSource()` benutzt die
aktuelle Dokumentversion und die Registry-Auswahl; es wird kein eigener
Analysekontext erzeugt. Ohne gueltige Analyse oder bei Mehrdeutigkeit wird
kein Highlight geliefert. Bei einem gewaehlten Include werden auch die
*ausgegebenen* semantischen Vorkommen durch ExpandedSpan und (soweit
vorhanden) genaue physische Source-Identitaet gefiltert. Makropositionen
haben keine Parser-Token-Spans; bei wiederholten Includes wird deshalb
fuer die Makroauswahl und -projektion die exakte Source verwendet. Fehlt
bei wiederholten Includes diese Information, bleibt der Highlight-Lookup
konservativ leer. Andere Ausfuehrungen derselben Datei werden nicht mit
hervorgehoben, auch wenn sie dieselbe Deklaration verwenden.

Die Projektion nutzt `SymbolUsageIndex.lookupAccess()` fuer einzelne
Referenzen: Read -> LSP Read, Write -> LSP Write, alles Uebrige -> Text.
Deklarationen, Makros und Operatorzeichen sind Text. Das LSP-Protokoll kennt
keine eigenen Werte fuer Metadaten-, Adress- und Compilerverwendungen.
Identische physische Bereiche werden dedupliziert; unterschiedliche Arten
am selben Bereich ergeben Text. Die Reihenfolge ist deterministisch.
Die LSP-Zahlenwerte werden lokal typisiert, ohne Runtime-Abhaengigkeit
auf das LSP-Paket im reinen Provider. `server.ts` registriert die Capability
`documentHighlightProvider` und den Handler `onDocumentHighlight`.
Definition und Declaration bleiben unveraendert. Keine neue Analyse,
kein erneuter Namenslookup, kein Compiler- oder Transportformatwechsel.

Regressionen: `documentHighlights.test.ts` prueft lokale und transportierte
Analysen, gleichnamige lokale Symbole, SPC/PROC, Dokumentgrenzen,
Operatorueberladungen und Cursorgrenzen, Metadaten- und Compilerzugriffe,
Makropraezedenz, mehrfach ausgefuehrte externe und interne Includes sowie
mehrdeutige und kollidierende Vorkommen. Der bestehende
`analysisResultProviderParity.test.ts` enthaelt zusaetzlich Registry-basierte
Provider-Paritaetspruefungen. Kein Zugriff auf den konkreten VS-Code-Client
in der Entwicklungsumgebung; Darstellung und Farben bestimmt der Client.

## Paket 03 – Gemeinsames semantisches Aufrufmodell (implementiert)

`semantic/semanticCallModel.ts` definiert das abgeschlossene, LSP-freie
Aufrufmodell. `CallableIdentity` ist der originale Deklarations-SourceValue
innerhalb genau einer Uebersetzungseinheit. Gleiche Schreibweise, Signatur
oder physische Position bedeuten nicht gleiche Identitaet. Insbesondere
bleiben ueberladene Operatoren und mehrfach expandierte Includes getrennt.
`SemanticCallable` beschreibt PROC-, OPERATOR- und TASK-Ruempfe sowie
PROC/ENTRY-Schnittstellen ohne lokal zugeordneten Rumpf. Start, Name und
optionales Ende sind separate SourceValues, keine kuenstlich ueber
Dateigrenzen zusammengezogene Location. Signaturen werden nicht dupliziert;
sie bleiben in den bestehenden semantischen Typen und Indizes.

`SemanticCall` trennt syntaktisch-semantische Aufrufform (statement,
function, operator) von Dispatch (static, indirect, builtin, unresolved).
Ein statisches Ziel ist die Identitaet einer bereits bekannten Deklaration;
bei lokaler SPC/PROC-Beziehung wird in Paket 04 die vorhandene lokale
Deklarationsrelation verwendet, keine Namenssuche. Eine externe Schnittstelle
ist ein statisch gebundenes Ziel, aber kein bekannter Implementierungsrumpf.
Bei indirektem Aufruf kann die Deklaration des REF-Speicherobjekts vermerkt
werden, jedoch niemals als statisches Aufrufziel gelten. Builtins haben
keine erfundenen Benutzerruempfe. Intrinsische Operatoren werden nicht als
Aufrufe modelliert. TASK ist als Caller, nicht als CALL-Ziel zugelassen;
Aktivierung und Runtime-Einstiege sind getrennte zukuenftige Beziehungen.

Der Status accepted/notAccepted/unchecked unterscheidet die erfolgreiche
semantische Pruefung von abgelehnter oder unvollstaendiger Pruefung und
noch nicht geprueften Faellen. Er ist kein Nachweis der Laufzeitausfuehrung.
Ein erkanntes statisches Ziel bleibt auch bei ungueltigen Argumenten als
Aufrufversuch darstellbar. Unaufgeloeste Ziele koennen nicht accepted sein.
Der spaetere Index soll statische Zielbeziehungen und Pruefstatus getrennt
abfragbar machen; LSP-Projektion und spaetere Analysen koennen explizit
filtern. `SemanticCallModel` kopiert abgeschlossene Fakten und dedupliziert
identische Fakten anhand der SourceValue-Identitaet. Widerspruechliche
abgeschlossene Fakten sind ein interner Invariantenfehler, keine
Quelltextdiagnose. Vorlaeufige Fakten und ihre Aufloesung gehoeren in den
Produzenten, nicht in dieses Modell. Der Konstruktor prueft, dass bekannte
Caller Ruempfe und statische Ziele passende Deklarationen sind.

`semantic/callableBody.ts` liefert die lexikalische AST-Rumpfzuordnung.
`enclosingCallableBody()` betrachtet die tatsaechliche Zugehoerigkeit zum
body-Array der naechsten PROC/TASK/OPERATOR-Deklaration. BLOCK und REPEAT
sind keine eigenen Caller, Deklarationskoepfe keine Rumpfanweisungen. Eine
Include-Datei erbt die Rumpfzugehoerigkeit des expandierten AST, nicht die
physische URI des Callers. Eine abgelehnte innere Deklaration darf nicht
stillschweigend als aeusserer Caller interpretiert werden. Die strukturelle
Projektion `describeCallableBody()` entscheidet nicht ueber die semantische
Zulaessigkeit der Deklaration; dies bleibt beim Produzenten.

Paket 04 muss die Fakten an den echten Aufrufentscheidungen erfassen,
insbesondere implizite parameterlose Funktionsauswertung von einem
REF-PROC-Adresstransfer unterscheiden. `procedureAddressType()` kann einen
zunaechst als Funktionswert aufgeloesten nackten Namen kontextuell als
Adresse interpretieren (Zuweisung und Formalparametertransfer). Ein frueher
Typ-Lookup allein beweist daher keinen Aufruf. Nur die endgueltige
Parameterentscheidung darf eine vorlaeufige Klassifikation aendern;
Probe-Kontexte verworfener Operatorueberladungen bleiben ohne Seiteneffekte.
Nicht als Aufruf erkannte Feldzugriffe, Adressbildung, INIT-Referenzen und
reine Signaturinformationen werden nicht nachtraeglich zu Kanten umgedeutet.
Die Zuordnung von statischem Ziel, Validierungsstatus und Rumpf darf keine
zweite Typ- oder Overload-Aufloesung ausloesen.

Das abgeschlossene Modell soll im SemanticContext gehalten werden; der
abgeleitete eingehende/ausgehende Index kann wie CallSignatureIndex einmal
pro Analysis aufgebaut werden. Paket 03 implementiert bewusst noch nicht
den Produzenten, Context-Anschluss, Index oder Transport. So entstehen
keine nur teilweise publizierten Aufrufdaten, die beim Worker-Roundtrip
stillschweigend verloren gehen. Paket 04 erfasst und indexiert die Fakten;
Paket 06 uebernimmt sie in den Transport mit passenden Versionsaenderungen.
Vor vollstaendigem Transport wird die LSP-Funktion nicht aktiviert.

`semanticCallModel.test.ts` prueft Rumpfzuordnung bei real geparstem
PROC/TASK/OPERATOR, BLOCK/REPEAT, Headergrenzen und physisch getrennten
Include-Aufrufstellen, identische physische Orte mit unterschiedlichen
SourceValues, Rekursion, externe Schnittstellen, indirekte und Builtin-
Aufrufe, Duplikate sowie die Modellinvarianten. Keine Aenderung der
bestehenden Analyse, Diagnosen, package.json oder Transportversionen.


### Document Highlights: explizite Zugriffe auf STRUCT-Komponenten (V0.5.4 Paket 02, Korrektur)

STRUCT-Komponenten sind bereits durch ihre Deklarations-SourceValues gebunden,
aber waren bisher im `UnusedSymbolAnalyzer` von der Erfassung im
`SymbolUsageIndex` ausgeschlossen. Daher konnte `lookupAccess()` bei einer
Komponentenselektion keine Zugriffskategorie liefern und Document Highlights
zeigte ausschliesslich `Text`.

Die Erfassung von Verwendungsdaten und die Eignung fuer Unused- bzw.
Zugriffswarnungen sind getrennte Entscheidungen. Der `UnusedSymbolAnalyzer`
erfasst nun auch Komponenten mit dem vorhandenen `SymbolAccessClassifier`.
Eine Komponentenverwendung bezeichnet alle expliziten Selektionsvorkommen
derselben Komponentendeklaration, nicht die Laufzeitzugriffe einer einzelnen
STRUCT-Instanz. Eine vollstaendige Strukturzuweisung oder Uebergabe kann
Komponenten implizit verwenden, ohne sie zu nennen. Deshalb bleibt `unused`
fuer Komponenten konservativ falsch, und es werden weder eigenstaendige
Unused-/Zugriffswarnungen noch `CrossUnitUnusedFact`-Eintraege fuer sie erzeugt.

Die Klassifikation nutzt die in V0.5.3 eingefuehrte Erkennung von REF-Grenzen:
`H.Link = Obj` schreibt `Link`, `H.Link.Value = 2` liest `Link` und schreibt
`Value`. Die Deklaration bleibt neutral, gleichnamige Komponenten verschiedener
Strukturtypen bleiben unabhaengig. Selektierte Metadatenoperanden werden wie
bisher konservativ behandelt; keine neue Alias- oder Datenflussanalyse.

Keine LSP-seitige Neuklassifikation, keine Transportformataenderung: vorhandene
`SymbolUsage`-Eintraege und die bestehenden Komponentensymbole werden bereits
vom SemanticGraphTransport unter Erhaltung ihrer Identitaet transportiert.
Regressionstests sichern die Highlight-Kategorien lokal und nach dem
AnalysisResult-Roundtrip sowie den Ausschluss von Komponenten aus
kontextuebergreifenden Unused-Nachweisen ab.

## Paket 04 – Aufbau des semantischen Aufrufindex (V0.5.4)

`SemanticCallCollector` haelt analyselokale Aufruffakten mit AST-Eigentuemer.
Der SemanticAnalyzer meldet die eingefuehrten PROC/TASK-Ruempfe, akzeptierte
SPC-Schnittstellen und registrierten Operatorruempfe an den Collector.
CALL-Statements liefern Ziel und Pruefstatus am bestehenden Lookup und an
der gemeinsamen Aktualparameterpruefung. Der ExpressionTypeResolver erfasst
Funktionsaufrufe an der Entscheidung ProcedureType nach Selektoraufloesung,
implizite parameterlose Funktionsauswertung, Builtin-Aufrufe und die
Ergebnisse der bestehenden Overload-Aufloesung. Intrinsische Operatoren,
Feldindizes und Builtin-Wertnamen sind keine Aufrufkanten. Unbekannte
CALL-Ziele bleiben unresolved; mehrdeutige Operatorversuche werden als
solche erfasst, ohne eine Zieldeklaration zu erfinden. Ein unbekannter
Klammerausdruck wird dagegen nicht pauschal als Funktionsaufruf interpretiert.

Ein nackter Funktionsname kann vorlaeufig als Funktionsaufruf erfasst werden.
Wenn `procedureAddressType()` in der Zuweisung oder der produktiven
Aktualparameterpruefung die Adressbedeutung feststellt, verwirft der Collector
diese Aufruffakta anhand desselben SourceValue. Der Diagnose-freie
Operator-Probekontext implementiert die optionale Erfassungsfunktion nicht:
verworfene Kandidaten koennen weder Aufrufkanten erzeugen noch unterdruecken.
INIT-Adressbindungen sind keine Funktionsaufrufe. Die Erfassung folgt den
vorhandenen semantischen Entscheidungen, nicht den Symbolreferenzarten oder
einer zweiten Typpruefung. Bei syntaktischer/semantischer Recovery vor einer
Transferentscheidung kann der Kontext noch unvollstaendig sein; das Modell
ist kein Kontrollfluss- oder Ausfuehrungsnachweis. Auswertungskontexte wie
Metadatenoperationen und fehlerhafte Ausdruecke benoetigen bei einer spaeteren
Laufzeit-/Datenflussanalyse eine eigene Betrachtung. Insbesondere werden
keine neuen Aufrufregeln fuer bislang nicht aufgeloeste REF-PROC-Formen
implementiert.

`finish()` ordnet Aufrufstellen ueber `enclosingCallableBody()` den
registrierten Ruempfen zu. Aufrufe in nicht registrierten Ruempfen werden
nicht als Kanten eines anderen Callers publiziert. Eine lokale SPC/PROC-
Relation vereinigt Schnittstelle und Rumpf unter der Definition; eine nicht
gepaarte Schnittstelle behaelt ihre eigene Identitaet ohne bekannten Rumpf.
CALL-Fehler mit bekanntem statischem Ziel behalten das Ziel und den
Pruefstatus notAccepted. Indirekte Aufrufe haben optional die Identitaet des
REF-Speicherobjekts, aber kein statisches Ziel. Aufrufstellen ohne
Rumpfzuordnung koennen als Fakten ohne Caller erhalten bleiben.

Der `SemanticCallIndex` projiziert das abgeschlossene `SemanticCallModel`
einmalig auf Deklarations-, Aufrufstellen-, Caller- und statische Zielindizes.
`incoming()` erfasst nur statisch gebundene Aufrufversuche;
`outgoing()` behaelt auch indirekte, Builtin- und unaufgeloeste Aufrufstellen.
Die LSP-Projektion muss den Pruefstatus beruecksichtigen und darf
indirekte Aufrufziele nicht vortaeuschen. Kein Scope, Environment oder
lebender OperatorOverload wird exportiert. `SemanticContext.calls` bleibt
beim Hinzufuegen von Diagnosen und Symbolverwendungen erhalten.

Abweichend von der urspruenglichen Paketaufteilung wird der notwendige
Transport bereits zusammen mit dem Context-Anschluss implementiert, damit
das Modell zu keinem Zeitpunkt beim Worker-Roundtrip verloren geht.
SemanticGraph Version 8, AnalysisResult Version 9; AST-Graph unveraendert.
Nur abgeschlossene Modellfakten werden mit den bestehenden SourceValue-IDs
transportiert. Beim Dekodieren wird derselbe Index neu aufgebaut. Der
LSP-Request-Handler und die Projektion in CallHierarchyItems folgen in
Paket 05, einschliesslich Kontextgueltigkeit und physischer Include-Grenzen.
Paket 06 dient der weitergehenden Transport- und Regressionsabsicherung.

`semanticCallIndex.test.ts` prueft statische Aufrufe inklusive Rekursion,
SPC/PROC, Adressuebergabe und implizite Funktionsauswertung, REF-PROC,
Operatorueberladungen, Builtins, Fehlerstatus, abgelehnte Operatorruempfe
sowie wiederholte Includes. Dieselben Erwartungen gelten nach dem
AnalysisResult-Roundtrip; statische Zielidentitaeten werden zusaetzlich
gegen die bestehenden Bindungen verglichen. Keine neue Quelltextdiagnose
und keine Aenderung der bestehenden Sprachregeln.

## Paket 05 – Call Hierarchy (V0.5.4)

Der `CallHierarchyProvider` in der LSP-Schicht projiziert `SemanticContext.calls`
auf die drei Standard-LSP-Requests prepareCallHierarchy, incomingCalls und
outgoingCalls. Die Cursorentscheidung verwendet den gemeinsamen
Vorkommenslookup (inklusive Makrovorrang und Cursor-Fallback) und die bereits
gepaarte lokale SPC/PROC- bzw. SPC/TASK-Relation. Auch ein gebundenes
Adressvorkommen kann als Einstieg zur Hierarchie seiner Deklaration dienen;
es entsteht dadurch keine Aufrufkante. Typaufloesung und Overload-Aufloesung
werden nicht wiederholt. Pro Aufrufer bzw. statischem Ziel werden die
Aufrufstellen anhand der CallableIdentity gruppiert. Fehlerhafte statische
Aufrufversuche bleiben sichtbar, der Detailtext unterscheidet notAccepted und
unchecked von akzeptierten Aufrufen. Unbekannte, indirekte und Builtin-Ziele
bleiben im semantischen Index erhalten, haben jedoch keine erfundene
CallHierarchyItem-Deklaration. Aufrufe ohne Rumpf werden nicht als
Incoming-Caller ausgegeben. TASKs sind Aufrufer, Aktivierungen keine Kanten.

Ein Hierarchieeintrag transportiert im LSP-data-Feld die URI seiner
Uebersetzungseinheit, eine zufaellige Analyse-Generation und die Ordinalzahl
seiner Deklaration innerhalb des abgeschlossenen Modells. Die Generation
ist ueber eine WeakMap an das konkrete AnalysisResult gebunden (keine
Retention alter Compilergraphen). Eingehende/ausgehende Requests fragen die
DocumentRegistry nach dem frischen Ergebnis der urspruenglichen Einheit;
eine spaetere Include-Auswahl darf nicht zur Neubindung fuehren. Ein
ersetztes, invalidiertes oder nicht verfuegbares Resultat liefert keine
Kanten. Die Ordinalzahl ist keine versionsuebergreifende Symbol-ID.

Die Selektion verweist auf den physischen Deklarationsnamen; der Rumpfbereich
wird nur dann aus Start und Ende gebildet, wenn beide Anker und der Name in
derselben physischen Source-Ausfuehrung liegen und die Selektion enthalten
ist. Andernfalls gilt der Namensbereich. Die fromRanges des LSP-Protokolls
sind immer relativ zur Datei des Aufrufers. Aufrufstellen in anderen
physischen Dateien koennen dort nicht korrekt abgebildet werden. Die Kante
bleibt erhalten (gegebenenfalls mit leerer fromRanges-Liste), der Detailtext
zaehlt die ausgelassenen Stellen; es werden keine ersatzweisen oder falschen
Offsets erfunden. Mehrere identische physische Ranges werden dedupliziert.
Die semantischen Fakten bleiben vollstaendig. Unterschiedliche Ausfuehrungen
desselben Includes behalten ihre eigenen data-Identitaeten und werden bei
Bedarf im Detailtext unterschieden; die standardmaessige VS-Code-Baumansicht
kann Eintraege mit identischer URI und Range dennoch zusammenfassen. Kein
automatischer Wechsel des Include-Kontexts beim Oeffnen eines Hierarchieitems.
Diese Client-Grenzen werden bei der Erprobung in Paket 07 betrachtet.

Operator-Signaturdetails verwenden die bestehende semantische Typformatierung.
Keine neuen Transportversionen oder produktiven Compilerregeln. Tests pruefen
Gruppierung, Rekursion, SPC/PROC, Operatorueberladungen, REF-Adressverwendungen,
Cursor-Fallback, Makrovorrang, Cross-File-Ranges, wiederholte Includes sowie
veraltete Identitaeten, jeweils auch nach dem AnalysisResult-Transport.

## Paket 06 – Transport- und Regressionsabsicherung (V0.5.4)

Das produktive Aufrufmodell und seine LSP-Projektion bleiben unveraendert.
Der in Paket 04 bereits realisierte Transport wird jetzt explizit am
vollstaendigen AnalysisResult abgesichert. `semanticCallTransport.test.ts`
prueft zwei aufeinanderfolgende Encode/Decode-Roundtrips, die Identitaet der
Aufrufstellen und Deklarationen in Bindings, OperatorBindingIndex und
SemanticCallIndex, sowie die verschiedenen physischen Source-Ausfuehrungen
zweier Includes. Statische, indirekte, Builtin- und unaufgeloeste Aufrufe,
Rekursion, SPC/PROC, abgelehnte Aufrufversuche und REF-PROC-Adressuebergaben
bleiben unterscheidbar. Nicht kompatible Wire-Versionen, fehlende Modellfelder,
unbekannte SourceValue-IDs, widerspruechliche Fakten und unzulaessige
statische Ziele muessen beim Dekodieren abgelehnt werden; die Tests setzen
keine neuen Gueltigkeitsregeln im produktiven Compiler voraus.

Die bestehende Provider-Paritaetssuite erhaelt zusaetzlich einen Test mit
dem echten WorkerAnalysisExecutor, dem produktiven Worker-Einstiegspunkt
und der echten DocumentRegistry. Zwei Requests verwenden denselben Worker;
der zweite entfernt eine Operatoranwendung. Die erste Analyse wird mit
der lokalen Validator-Analyse verglichen, Include-Ausfuehrungen werden
getrennt selektiert, alte Hierarchieitems nach Invalidierung und Ersetzung
abgewiesen, und die neuen eingehenden und ausgehenden Kanten geprueft. Damit
ist der Test nicht auf einen structuredClone-Roundtrip oder einen simulierten
Worker beschraenkt. Er benoetigt die regulaeren Projektabhaengigkeiten.

Die unveraenderte HTTP-Server-Referenz wurde ausserhalb des Repositories
analysiert und das vollstaendige Ergebnis kodiert, geklont, dekodiert und
erneut kodiert. Alle 193 Callable-Deklarationen und 918 Aufruffakten (607
statische, 305 Builtin-, sechs indirekte) blieben erhalten, ebenso die
Identitaetsbeziehungen zu den semantischen Bindings und die bisherigen
Diagnosen (0 Fehler, 195 Warnungen im Hauptmodul). Dies ist ein Test des
Wire-Formats, nicht des realen Worker-Threads oder der VS-Code-Oberflaeche.
Die praktische Erprobung am HTTP-Server bleibt Paket 07 vorbehalten.
Keine neuen Transportversionen, keine neuen Sprachregeln und keine
Aufnahme des HTTP-Quelltexts in den LSP-Testbestand.


## Paket 07 – Praktische Erprobung und Abschluss (V0.5.4)

Die praktische Erprobung in der Entwicklungsumgebung des Anwenders am
3. Dezember 2026 bestaetigt die Funktionsfaehigkeit der Call Hierarchy
und der zuvor erprobten Document Highlights. Die Umschaltung zwischen
Incoming und Outgoing Calls war zunaechst nicht unmittelbar auffindbar;
das README beschreibt deshalb nun die Aktion in der Titelleiste der
Referenzansicht sowie den alternativen Weg ueber das Kontextmenue eines
Hierarchieeintrags. Es handelt sich um Standardfunktionen des VS-Code-Clients,
nicht um neue PEARL-spezifische Requests oder Einstellungen.

Die automatisierte Referenzanalyse aus Paket 06 (0 Fehler, 195 Warnungen
im HTTP-Hauptmodul, 193 Callables und 918 Aufrufstellen nach Transport)
bleibt der dokumentierte technische Vergleichsstand. Die praktische
Rueckmeldung ist eine qualitative Funktionsbestaetigung, keine separate
Messung von Laufzeit oder Speicherbedarf. Ein explizites Ergebnis des
vollstaendigen lokalen Builds und der zuvor blockierten Worker-Tests
liegt in dieser Rueckmeldung nicht vor. Die in Paket 05 dokumentierten
Grenzen bei dateiuebergreifenden Aufrufbereichen, mehrfachen Include-
Ausfuehrungen und dynamischen REF-PROC-Zielen gelten weiterhin.

Paket 07 schliesst den vorgesehenen Navigations-Entwicklungsstrang ab.
Keine produktiven Aenderungen, keine Aenderung der Transportversionen
oder der package.json, keine Aufnahme des HTTP-Quelltexts in das Repository.
Die noch ausstehenden Originalcompilerproben der Runde 12 bleiben eine
unabhaengige Aufgabe.


## V0.5.5 – Überarbeitung der Hover-Dokumentation

### Paket 01 – Bestandsaufnahme und Gestaltungsregeln

Ziel ist eine kompakte, konsistente, englischsprachige Dokumentation für
PEARL-Programmierer. Die Dokumentation beschreibt die Sprache, ihre
RTOS-UH-spezifischen Eigenschaften und die tatsächlich vorliegenden
semantischen Informationen, nicht die interne Implementierung des LSP.
V0.5.5 verändert keine Sprachregeln, Diagnosen, Analyseergebnisse oder
Navigationsentscheidungen. Die Überarbeitung der Diagnosetexte ist V0.5.6,
die Unterdrückung von Diagnosen V0.5.7 vorbehalten.

**Bestandsaufnahme (Stand V0.5.4):** Der Dokumentationsbereich enthält 98
produktive TypeScript-Dateien und elf Testdateien. `server.ts` unterscheidet
in `onHover` Compileroptionen, externe bedingte Übersetzung, Makros bzw.
interne Compilersteuerung und den AST-Hover. Die bestehende Reihenfolge,
Vorkommensidentität und Behandlung mehrfach ausgeführter Includes bleiben
unverändert. `AstLookupResultDocumentationProvider` delegiert an den
DocumentationProvider des gefundenen Knotens. Die gemeinsame semantische
Darstellung erfolgt u.a. in `semanticSymbolDocumentation.ts`,
`semanticTypeDocumentation.ts`, `semanticConstantValueDocumentation.ts`,
`operatorSignatureDocumentation.ts`, `callSignatureFormatting.ts` und
`problem/expressions/expressionTypeDocumentation.ts`. Die Textquellen
umfassen außerdem `semantic/builtins/builtinCatalog.ts` und
`semantic/builtins/builtinSignature.ts` sowie gemeinsam genutzte Hilfetexte
(z.B. `formattedIoHelp.ts`). Eine bloße Übersetzung der Provider wäre daher
nicht ausreichend. Signature Help benutzt `formatCallSignature`, Call
Hierarchy `formatSemanticType`; Änderungen gemeinsamer Formatierer sind
auch für diese Verbraucher abzusichern.

Konkrete Befunde:

- `oneIdentifierOrListDocumentationProvider.ts` beschreibt, ob ein Name
  in einer geklammerten Liste stand. Diese Information ist für den AST,
  nicht für die Benutzerdokumentation erforderlich.
- `repetitionDocumentationProvider.ts`, `blockDocumentationProvider.ts`
  und `repetitionExpressionDocumentationProvider.ts` enthalten Hinweise
  auf nicht implementierte Analyseschritte oder darauf, wie der Parser
  arbeitet. Sie sind unabhängig von der aktuellen Implementierung durch
  fachliche Erklärungen zu ersetzen.
- Modulsteuerung (P, S/SC, MAXERR, SETLINE), Compileroptionen, I/O-Hilfe,
  Compilersteuerung und verschiedene Statement-Provider enthalten deutsche
  Texte. Bei `/*+G*/` sind die Unabhängigkeit von GLOBAL und die Position
  vor der ersten TASK nützliche Informationen; der Handbuchverweis und
  die Begründung aus der internen Laderstruktur sind keine notwendigen
  Bestandteile eines Hovers. Der alte Hover verlangte fälschlich GLOBAL;
  dies wurde in Paket 05 entsprechend der bestehenden Semantik korrigiert.
- Builtin-Beschreibungen, synthetische Parameternamen und generische
  Ergebnistypangaben sind teilweise deutsch. CALL- und NameSegment-Provider
  ergänzen zudem eine Quellenangabe. Quellen- und Verfügbarkeitsmetadaten
  dürfen erhalten bleiben; reine Quellenangaben werden nicht angezeigt.
- `semanticSymbolDocumentation.ts` kombiniert teilweise doppelte Angaben
  (z.B. global variable und Global object). Deklarations-, Verwendungs- und
  Parameter-Hover müssen dieselben fachlichen Informationen konsistent
  darstellen, ohne gleichartige Aussagen mehrfach auszugeben.

**Verbindliche Darstellungsregeln:**

1. Alle vom LSP erzeugten Hover-Texte in Englisch. PEARL-Schlüsselwörter,
   Quelltextnamen, Dateinamen, Literale, Makroersetzungen und übernommene
   dokumentarische Parameternamen bzw. XHELP-Texte bleiben unverändert.
2. Auf Namen: aussagekräftige Überschrift mit dem Namen, fachliche Art
   des Symbols, Typ bzw. Signatur und nur relevante zusätzliche Fakten.
   Auf Schlüsselwörtern und Operatoren: Schlüsselwort bzw. Operator in der
   Überschrift, kurze Erklärung der Bedeutung und nötigenfalls Bedingungen,
   Einschränkungen oder ein kurzes Beispiel. Keine künstliche Mindestlänge.
3. Englische Fachbegriffe konsistent verwenden: variable, constant,
   structure component, parameter, argument, procedure, function, task,
   type, reference, passed by value, passed by identification. PEARL-Formen
   wie INV, IDENT, REF, PROC, RETURNS, GLOBAL, INIT, PRESET unverändert.
   Satzförmige Erläuterungen enden mit einem Punkt. Kurze Feldwerte nicht.
4. Markdown: ein Haupttitel pro Dokumentationseinheit, kurze Absätze,
   fett gesetzte Feldbezeichnungen mit Doppelpunkt, Inline-Code für Namen,
   Typen und kurze Signaturen, PEARL-Codeblöcke für längere Beispiele.
   Bestehende gemeinsame Markdown-Helfer nutzen und Quelltext-Escaping
   testen. Zusammengesetzter Makro-/Compilersteuerungs-Hover darf mehrere
   getrennte Dokumentationseinheiten enthalten.
5. Relevante Fakten bleiben erhalten: Typ, Ausdruckstyp (wenn er vom
   Deklarationstyp abweicht oder für das Verständnis nötig ist), tatsächlich
   gewählte Überladung, Parameterübergabe und Zuweisungsschutz, INIT-Wert,
   ausgewerteter Konstantenwert, PRESET, Include-Herkunft, Shell-Schnittstelle,
   bedingte Übersetzung und wirksame Compilersteuerung. Initialwerte sind
   keine aktuellen Laufzeitwerte. Unterscheidbare Signaturen und echte
   RTOS-UH-spezifische Voraussetzungen (z.B. FPU-Modus) nicht entfernen.
6. Keine Parser-/AST-Details, Test- oder Implementierungsstände, Aussagen
   über fehlende empirische Absicherung, Kapitel-/Seitenverweise oder
   Begründungen aus der Compilerimplementierung im Benutzertext. Solche
   Erkenntnisse bleiben in Architektur, Tests, Katalogmetadaten und
   Quelltextkommentaren. Keine ungesicherte Behauptung durch das Entfernen
   eines Vorbehalts zur vermeintlich gesicherten Sprachregel machen: im
   Zweifel nur die tatsächlich bekannte fachliche Aussage darstellen.
7. Fehlende semantische Fakten weglassen; ein sinnvoller syntaktischer
   Fallback bleibt möglich. Unaufgelöste bzw. unvollständige Eingabe nicht
   mit einem erfundenen Typ oder Wert versehen. Bei bedingter Übersetzung
   nicht ausgewertet, fehlgeschlagen und tatsächlich false unterscheiden;
   der aktive Zweig bleibt eine fachlich relevante Information.

**Architekturgrenzen:** DocumentationProvider und gemeinsame Helfer
bleiben zuständig. Kein zweiter AST-Lookup, keine neue Typauflösung und
kein globaler String-Filter im LSP-Handler. Keine Übersetzung nachträglich
am gerenderten Markdown. Gemeinsame Präsentationslogik kann zusammengeführt
werden, ohne Compilersemantik in den Dokumentationsbereich zu verlagern.
Bei Builtins unterscheiden wir fachliche Signaturdaten von synthetischen
Anzeigenamen. Diagnose-relevante Daten und Texte werden nicht nebenbei
verändert. Das Formatieren der vorhandenen Fakten bleibt unabhängig vom
Vorhandensein einer vollständigen Analyse. Die Transportversionen bleiben
unverändert, sofern keine neue fachliche Information transportiert wird;
für dieses Vorhaben ist keine solche Änderung vorgesehen.

**Paketplanung:**

- 01: Bestandsaufnahme, Gestaltungsregeln und Abgrenzung (dieses Paket).
- 02: Gemeinsame Darstellung von Symbolen, Typen, Werten und Signaturen;
  Builtins und deren gemeinsam genutzte Anzeige, Markdown-Regressionsfälle.
- 03: PROBLEM-Deklarationen, Spezifikationen, Typen, Parameter, Dimensionen
  und Identifikatoren; konsistente Deklarations- und Verwendungs-Hover.
- 04: PROBLEM-Ausdrücke und Anweisungen einschließlich I/O, Synchronisation,
  Tasking, Kontrollstrukturen und Operatoren.
- 05: MODULE, SYSTEM, Compileroptionen, Präprozessor und interne
  Compilersteuerung; einheitliche englische Zustandsangaben und Herkunft.
- 06: Gesamtprüfung, lokale/transportierte Provider-Parität, Signature
  Help, Call Hierarchy und Diagnose-Regressionsvergleich am getrennten
  HTTP-Server; praktische Erprobung und Abschluss.

Die Überarbeitung überprüft in jedem Paket auch bereits englische Texte,
nicht nur die deutschen. Tests sollen fachlich relevante Inhalte,
Auswahlentscheidungen und Markdown-Struktur absichern und nicht unnötig
an reine Satzformulierungen gebunden sein. Alte Tests mit deutschen
Solltexten werden gezielt auf englische Ausgaben umgestellt. Die
Originalcompilerproben bleiben unabhängig. Paket 01 dokumentiert nur die
Entwurfsentscheidung; keine produktive Änderung und kein Testlauf.

#### V0.5.5, Paket 02: Gemeinsame Präsentationslogik und Builtins

- `semanticSymbolDocumentation.ts` bezeichnet ausgewertete benannte
  Konstanten als constants und Prozeduren mit Ergebnis als functions.
  GLOBAL wird nicht doppelt dargestellt. Parameter werden einheitlich
  als parameter bezeichnet; passing mode und INV sind eigene Fakten.
  Der Ergebnistyp steht in der Signatur; ein separates Result-type-Feld
  ist nur ein Fallback bei fehlender Signatur. INIT und ausgewerteter
  Konstantenwert bleiben unterschiedliche Informationen.
- `formatProcedureParameter` stellt die gemeinsame PEARL-Notation für
  Typen, benannte Call-Signaturen, Operator-Hover und die bisher namenlose
  Operator-Signatur in Call Hierarchy bereit. Die Form der fachlichen
  Typdarstellung (einschließlich REF INV, IDENT, PROC_C und Dimensionen)
  bleibt unverändert. Keine erneute Typauflösung.
- Die Builtin-Signaturformatierung liegt vollständig in
  `documentation/callSignatureFormatting.ts`. Hover und Signature Help
  benutzen dieselbe Formatierung einschließlich der UTF-16-Parameter-
  bereiche, wiederholbarer Parameter und argumentabhängiger Ergebnistypen.
  Ein value-Builtin wie NOW erscheint als Wert mit Typ, nicht als Aufruf.
  `builtinDocumentation.ts` wird von CALL und NameSegment gemeinsam benutzt.
  Englische Katalogbeschreibungen, Verfügbarkeit und echte FPU-Voraussetzungen
  werden angezeigt; Quellenmetadaten bleiben im Katalog und werden nicht
  ausgegeben. Synthetische Parameternamen erhalten bei Bedarf `displayName`;
  der bisherige `name` bleibt Diagnose- und Schnittstellenmetadatum.
  Dokumentierte Schnittstellennamen (z.B. anf/end der Stringfunktionen)
  bleiben unverändert. Keine Änderung der Builtin-Typmuster, Argumentprüfung
  oder Diagnosemeldungen. Der Transport referenziert den Katalog weiterhin
  ausschließlich über den Builtin-Namen und benötigt keine neue Version.
- `inlineCode` und `appendCodeField` ergänzen die bestehenden Markdown-
  Helfer für dynamische Feldwerte. Code-Spans verwenden einen ausreichend
  langen Backtick-Begrenzer und erforderlichenfalls Abstand; dadurch bleiben
  u.a. Zeichenliterale mit Backticks, Signaturen und Dateinamen unverfälscht.
  Symbol-, Wert-, Ausdruckstyp- und Include-Herkunftsfelder verwenden diese
  Helfer. Include-Herkunft heißt jetzt `Declared in`; die Auswahl des
  physischen Ursprungs bleibt unverändert.
- Die angebundenen CALL-, NameSegment- und Formalparameter-Provider nutzen
  bereits die neue Darstellung. Der vollständige Abgleich der übrigen
  Deklarationsprovider folgt in Paket 03, der Ausdrucks- und Anweisungs-
  provider in Paket 04. Insbesondere wird in Paket 04 die bisher zusätzlich
  angezeigte Expression type-Angabe auf fachlich notwendige Fälle geprüft.

Regression: Katalogweite Prüfung der Darstellung und Parameterbereiche,
CALL-/Ausdrucks-Hover einschließlich realem AnalysisResult-Roundtrip,
Konstanten-, GLOBAL-, Parameter- und Markdown-Tests. Der getrennte
HTTP-Server ergibt vor/nach der Änderung dieselben vollständigen Diagnosen
(einschließlich Codes, Positionen, Hinweisen und verwandten Positionen):
0 Fehler, 195 Warnungen und 150 Hinweise im Hauptmodul mit seinen Includes.
Die Compilersemantik und Transportversionen sind unverändert.

#### V0.5.5, Paket 03: PROBLEM-Deklarationen, Spezifikationen und Typen

- Deklarationsnamen erscheinen als eigene Überschrift mit den vorhandenen
  Symbol-, Typ-, Signatur- und Wertinformationen. Die Form einer
  Bezeichnerliste (mit/ohne Klammern) ist kein Benutzermerkmal. TYPE-
  Definition und Typverwendung nutzen denselben Symbolformatierer;
  insbesondere wird der tatsächlich aufgelöste Typ auch am Definitionsnamen
  angezeigt. Ohne semantischen Kontext werden keine Typen erfunden.
- PROC- und TASK-Namen benötigen keine zusätzliche Beschreibung der
  Deklarationssyntax. Die vorhandene Signatur ersetzt die redundante
  Parameteranzahl und RETURNS-Angabe. Die englische Beschreibung des
  Shell-Rückgabestatus bleibt ausschließlich an Shell-Einstiegspunkte und
  deren Zuordnungen gebunden.
- `parameterDocumentation.ts` ist die gemeinsame Präsentation der
  Übergabeart und des Zuweisungsschutzes für semantisch gebundene Parameter
  sowie syntaktische Fallbacks. Optionale Parameternamen in SPC-/REF-PROC-
  Signaturen sind keine Symboldeklarationen. Sie werden als Namen in einer
  Signatur angezeigt. IDENT und INV in diesen Signaturen sowie besondere
  Parametertypen (u.a. DATION und ihre Qualifikatoren) erhalten eigene
  DocumentationProvider. Die beiden betreffenden AST-Klassen ändern
  ausschließlich ihre Provider-Zuordnung, nicht ihre Lookup-Regeln,
  SourceValue-Identitäten, Struktur oder Semantik. Keine zusätzliche Bindung.
- INIT-Bezeichner verwenden die bereits vorhandenen Symbolbindungen und
  `referenceInitializerIdentifiers`. Ein bestätigtes REF-Initialisierungsziel
  wird als solches gekennzeichnet; es wird weder als Funktionsaufruf noch
  als Laufzeitwert interpretiert. Konstantenwert, Typ und Signatur stammen
  aus den gemeinsamen Formatierern. Ohne Bindung bleibt eine knappe
  syntaktische Beschreibung.
- Die englischen Texte für SPC, Prozedursignaturen einschließlich der
  C-Aufrufkonvention, Synchronisationstypen, Dimensionen und Initialisierung
  sind fachlich auf die vorhandenen Sprachinformationen beschränkt. Beispiele
  für Arraydimensionen zeigen die tatsächliche DCL-Syntax statt eines
  vermeintlichen DIM-Schlüsselwortes. Bereits geeignete englische Provider
  bleiben unverändert. Ausdrucks- und Anweisungs-Hover folgen in Paket 04.

Regression: 207 Tests bestanden (einschließlich neuer Tests für gruppierte
und einzelne Deklarationen, TYPE, INIT-Ziele und SPC-Parameter; jeweils
lokal und nach AnalysisResult-Transport). Die vollständigen HTTP-Diagnosen
sind bytegenau unverändert (0 Fehler, 195 Warnungen, 150 Hinweise im
Hauptmodul einschließlich seiner Includes). Der vergleichende TypeScript-
Typecheck enthält keine zusätzlichen Meldungen; der reguläre Build ist
hier wegen fehlender npm-Abhängigkeiten nicht überprüfbar. Keine Änderung
an Grammatik, semantischer Analyse, Diagnose- oder Transportformaten.

#### V0.5.5, Paket 04: PROBLEM-Ausdruecke und Anweisungen

- Die DocumentationProvider fuer Ausdruecke, Kontrollstrukturen,
  Zuweisungen, Labels, Tasking, Interrupts, Synchronisation, DATION-Steuerung
  und E/A verwenden englische Benutzertexte. Hinweise auf Parser- oder
  Semantikimplementierung, den Originalcompiler als Testinstanz sowie
  Handbuchabschnitte entfallen aus der Anzeige. Die bereits dokumentierten
  RTOS-UH-Sprachbeschraenkungen bleiben fachliche Hinweise (z.B. ganze
  Arrays bei TAKE, nicht bei SEND/GET/PUT/CONVERT). Keine neuen Sprachregeln
  oder Messungen zum Laufzeitverhalten.
- `intrinsicOperatorDocumentation.ts` liefert kurze Beschreibungen der
  eingebauten Bedeutung monadischer und dyadischer Operatoren, auch fuer
  die gebundene monadische Klammerform. Die vorhandene Operatorbindung
  hat Vorrang: bei einer gebundenen Ueberladung erscheint ausschliesslich
  ihre Signatur. Der Helfer entscheidet nicht ueber Anwendbarkeit,
  Prioritaet oder Ergebnis eines Operators. Ohne aufgeloesten Typ wird
  kein Typ erfunden.
- `appendExpressionTypeDocumentation` kann einen bereits dargestellten
  Typ erhalten. Nur wenn dessen formatierte Anzeige exakt der Anzeige des
  vorhandenen Ausdruckstyps entspricht, entfaellt das zusaetzliche Feld.
  Deklarierte Typen und Resultattypen werden aus den vorhandenen Fakten
  uebergeben; keine Textanalyse des fertigen Markdown, keine Aufloesung
  von Typaliasen fuer diese Praesentationsentscheidung. Abweichende
  Elementtypen, Selektortypen und konkrete polymorphe Builtin-Resultate
  bleiben sichtbar. Bei einem Builtin wird ein identisches, bereits
  angezeigtes Resultat nur bei einer einzelnen Signatur mit exaktem
  Ergebnismuster weggelassen. TRY beschreibt den festen Sprachresultattyp
  BIT(1) ohne ein zweites identisches Feld.
- Zeichenliterale verwenden den gemeinsamen inlineCode-Helfer. RETURN
  nutzt die vorhandene strukturelle Callable-Body-Zuordnung statt einer
  Suche nach dem naechsten PROC-Vorfahren; so wird auch ein OPERATOR-Rumpf
  korrekt bezeichnet. Die semantischen RETURN-Regeln bleiben unveraendert.
  Syntaktische Kontextangaben zu ELSE/FIN/ALT und REPEAT/END bleiben erhalten.

Regression: 112 Tests im Hauptlauf bestanden; die zwei zusaetzlichen
Ausdruckstests (Arrayelement, polymorphes Builtin-Ergebnis, lokale und
transportierte Analyse sowie Zeichenliteral mit Backtick) bestehen
zusammen mit den bisherigen 12 Ausdrucks-Hover-Tests separat. Die
vollstaendigen HTTP-Diagnosen sind bytegenau identisch (0 Fehler,
195 Warnungen, 150 Hinweise im Hauptmodul mit Includes). Der vergleichende
TypeScript-Typecheck ist unveraendert; der regulaere Build bleibt wegen
fehlender npm-Abhaengigkeiten ungeprueft. Keine Aenderung an AST, Grammatik,
Compilersemantik, Diagnose- oder Transportformaten. MODULE, SYSTEM und
Praeprozessor folgen in Paket 05.

Ergaenzung zu Paket 04: RETURN zeigt den semantisch aufgeloesten
RETURNS-Typ als `Expected result type`. Der Provider verwendet die
Bindung der umgebenden PROC-Deklaration bzw. die exakte Identitaet der
OPERATOR-Deklaration, nicht den Typ des zurueckgegebenen Ausdrucks.
Ohne bekannten Ergebnistyp entfaellt das Feld. Keine erneute Typaufloesung.

### V0.5.5 Paket 05: MODULE, SYSTEM, Praeprozessor und Compilersteuerung

- Die Provider fuer MODE, P, S/SC, MAXERR, SETLINE, Compileroptionen,
  externe bedingte Uebersetzung und interne Compilersteuerung verwenden
  englische Benutzertexte. Handbuchverweise und interne Begruendungen
  entfallen; fachliche Voraussetzungen, Grenzwerte und Wirkungen bleiben.
  Umfangreiche Syntaxuebersichten stehen am jeweiligen Schluesselwort,
  nicht nochmals bei jedem Argument. MAXERR begrenzt die Editor-Diagnostik
  nicht; SETLINE aendert keine physischen Editorpositionen.
- `/*+G*/` ist unabhaengig von GLOBAL. Die alte gegenteilige Hover-Aussage
  widersprach dem bestehenden CompilerControlAnalyzer und den Tests
  compilerControlGOption.test.ts. Die Platzierung direkt hinter PROC bzw.
  PROCEDURE und vor der ersten TASK bleibt dokumentiert. Keine Aenderung
  der Compilerregel. Optionsargumente und Vorzeichen werden unveraendert
  angezeigt, auch fuer -R. Die R-Dokumentation beschreibt die Reservation
  ohne eine neue Aussage ueber die Wirkung der einzelnen Vorzeichen.
- SYSTEM-Deklarationsnamen benutzen die kompakte Namensdarstellung;
  Geraetepfade, Adressen, Masken, Transferpfeile und Geraeteparameter
  bleiben unveraendert. Keine zusaetzliche Interpretation von Treiberdaten.
- Externe und interne bedingte Uebersetzung behalten die gemeinsame
  Formulierung `Condition satisfied` / `Condition not satisfied`.
  Nicht ausgewertete, fehlerhafte und fehlende Bedingungen bzw.
  Schalterwerte bleiben unterscheidbar. Keine neue Evaluierung im Hover.
  Der vorhandene Helfer fuer dynamisch lange PEARL-Codeblockbegrenzungen
  liegt jetzt in markdownUtils und wird auch fuer Makroersetzungen
  verwendet. Bereits formatiertes Markdown wird beim Zusammensetzen nicht
  erneut escaped; Quelltext, auch nichtenglischer, bleibt unveraendert.
  Die Include- und Lookup-Identitaeten bleiben unveraendert.

Regression: 152 Tests bestanden, eine bestehende Testsuite
(analysisResultProviderParity) startet wegen fehlender npm-Abhaengigkeit
nicht. Die drei neuen Tests pruefen Modul-/SYSTEM-Hover einschliesslich
AnalysisResult-Roundtrip, Compileroptionen sowie Makroersetzungen mit
Backticks und Umlauten. Vergleichender TypeScript-Typecheck bytegenau
unveraendert; regulaerer Build nicht nachgewiesen. HTTP-Referenz separat
analysiert: 0 Fehler, 195 Warnungen, 150 Hinweise; Diagnosevergleich
bytegenau identisch. Keine Aenderungen an AST, Grammatik, Semantik,
Diagnoseformat, LSP-Handlern oder Transportversionen. Die Gesamtpruefung
aller Hover-Ausgaben und die praktische Erprobung folgen in Paket 06.
Ergaenzung zu Paket 05: INCLUDE-Hover

INCLUDE-Direktiven werden vor dem AST verarbeitet. Der neue
IncludeDocumentationProvider verwendet daher die vorhandenen
IncludeOccurrence-Daten und denselben lookupIncludeTarget wie F12.
Interne #INCLUDE- und externe #include-Direktiven zeigen den tatsaechlich
aufgeloesten Dateipfad am Schluesselwort und Pfad. Verschachtelte Includes
werden nur im eindeutig ausgewaehlten Elternkontext aufgeloest. Leere,
erfolgreich eingebundene Dateien sind eingeschlossen. Fuer nicht ausgefuehrte,
fehlende oder mehrdeutige Includes wird kein Ziel erfunden. Der Hover-Handler
kombiniert vorhandene Makro-/Compilersteuerungsdokumentation mit dem
Include-Hover, ohne einen neuen Dateisystemzugriff auszufuehren.
Keine neuen Metadaten, keine Aenderung der Semantik oder Transportversion.
Drei neue Tests mit AnalysisResult-Roundtrip und 44 bestehende Tests bestehen.
Der vergleichende TypeScript-Typecheck zeigt nur verschobene Zeilennummern
im Server; der regulaere Build bleibt wegen fehlender npm-Abhaengigkeiten offen.

### V0.5.5 Paket 06: Gesamtprüfung und Abschluss

Die Schlussprüfung umfasst die 104 produktiven TypeScript-Dateien im
Dokumentationsbereich sowie die Builtin-Anzeigenamen und gemeinsamen
Signaturformatierer. Im generierten Benutzertext wurden keine weiteren
deutschen Beschreibungen, Handbuchverweise oder Entwicklungsstandhinweise
gefunden. Deutsche Diagnose-relevante Builtin-Parameternamen bleiben intern
bewusst erhalten; Quelltext und Benutzerdokumentation werden nicht übersetzt.

Die Überschriften gebundener Namen in Ausdrücken und CALL, bei Labels,
GOTO, FORMAT/R und #DEFINE verwenden dieselbe Inline-Code-Notation wie
Deklarationen. Damit bleiben auch Unterstriche unverändert sichtbar.
Für die dynamischen PEARL-Ausschnitte bei ELSE, FIN, ALT, OUT und END
von Wiederholungen wird der vorhandene `pearlCode`-Helfer genutzt; auch
fehlerhafte Eingaben mit Backtick-Sequenzen zerstören den Codeblock nicht.
Keine neue semantische Analyse und kein nachgelagerter Textfilter.
Das README beschreibt die englische Hover-Ausgabe, den erwarteten
RETURN-Typ, die Include-Ziele und die gemeinsame Signaturformatierung.

Die 83 Documentation-Tests einschließlich der zwei neuen Tests bestehen.
Die erweiterten Namens- und FORMAT-Fälle wurden danach separat zusammen
mit den bisherigen Tests der beiden betroffenen Dateien geprüft (9/9).
Der vergleichende TypeScript-Typecheck zeigt exakt dieselben Meldungen
wie nach der INCLUDE-Ergänzung; der reguläre Build bleibt wegen fehlender
npm-Abhängigkeiten ungeprüft. Der HTTP-Server wird getrennt analysiert:
0 Fehler, 195 Warnungen, 150 Hinweise im Hauptmodul mit Includes.
Der vollständige Diagnosevergleich ist bytegenau identisch.

Die praktische Erprobung im Editor und der reguläre lokale Build/Testlauf
sind noch zu bestätigen. Compilersemantik, AST, Navigation, Diagnosecodes,
Diagnosemeldungen und Transportversionen werden nicht verändert. Die
Überarbeitung der Diagnosemeldungen folgt getrennt in V0.5.6.

Zusätzlicher HTTP-Hover-Roundtrip: 35.521 AST-Knoten wurden besucht,
34.393 zuordenbare eigene SourceValues geprüft und 26.711 nichtleere
Provider-Ausgaben aus 66 AST-Knotenklassen verglichen. Alle Ausgaben sind
vor/nach AnalysisResult-Transport identisch. Die Suche nach den
Entwicklungsstandhinweisen ergab nur das originale HTTP-Zeichenliteral
`501 Not Implemented`, das absichtlich unverändert bleibt. Dieser Test
prüft AST-Provider, nicht die tatsächliche VS-Code-Clientdarstellung oder
sämtliche nicht AST-basierten Präprozessor-Hover; letztere werden durch die
gezielten Documentation-Tests abgedeckt.

Der repositoryweite Regressionstestlauf über alle 220 Testdateien mit
lokalem TypeScript-Transpile-Hook wurde auf dem Stand einschließlich
INCLUDE-Ergänzung (vor den letzten reinen Formatierungskorrekturen)
ausgeführt: 1.845 bestandene und 30 durch die fehlenden regulären
VS-Code-/Worker-Abhängigkeiten blockierte Testfälle bzw. Testsuiten.
Die betroffenen Documentation-Tests wurden auf dem Schlussstand erneut
vollständig geprüft. Der Transpile-Hook ersetzt nicht den regulären
Build oder `run-tests.sh` in der vollständigen Entwicklungsumgebung.

## V0.5.6: Englische, einheitliche Diagnosemeldungen

### Paket 01: Bestandsaufnahme und Darstellungskontrakt

V0.5.6 vereinheitlicht die vom Compiler und Language Server erzeugten
Diagnosetexte. Die Diagnoseentscheidung bleibt an der bisherigen Stelle.
Das gilt auch fuer Fehlermeldungen bei unvollstaendigem Quelltext,
Warnungen, Inaktivitaetshinweise und sichtbare Zusatzinformationen.
Nicht Gegenstand sind interne Logs, Exceptions der Infrastruktur,
Hover-Dokumentation, Sprachregeln oder Diagnoseunterdrueckung.

Bestandsaufnahme auf dem rekonstruierten V0.5.5-Schlussstand:

- Lexer, externer Praeprozessor, interner Praeprozessor und Parser erzeugen
  `Problem`-Objekte ueber `ProblemCollection`. ParserBase stellt gemeinsame
  Erwartungs- und Recovery-Helfer bereit. Viele Meldungen sind bereits
  englisch, muessen aber ebenfalls auf konsistente Formulierung geprueft
  werden. Eine statische Suche nach direkten Problem-/Collection-Aufrufen
  findet 70 produktive Parserdateien; das ist keine Zahl von Meldungen.
- Semantische Meldungen entstehen vor allem in SemanticAnalysisState,
  SemanticAnalyzer und den spezialisierten Validatoren/Resolvern. Der
  UnusedSymbolAnalyzer und CompilerControlAnalyzer sind eigenstaendige
  Quellen. SemanticDiagnosticCode enthaelt aktuell 141 Eintraege. Der
  Validator ueberfuehrt semantische Diagnosen in Problem-Objekte.
- Der Validator erzeugt zudem Makro-Unused-Warnungen und Inaktivitaetshinweise.
  DiagnosticMapper bildet Problem samt Position, Tags und vorhandenen
  Zusatzinformationen auf LSP ab. DiagnosticPublicationManager ergaenzt
  im projektweiten Include-Ueberblick derzeit deutsche Kontextangaben.
- Der semantische Graph und AnalysisResult transportieren die fertigen
  Texte, Codes und vorhandenen Related Locations. Es gibt keinen Anlass,
  fuer eine Textueberarbeitung das Transportformat zu aendern.
- Diagnose-relevante synthetische Builtin-Parameternamen sind in V0.5.5
  absichtlich nicht umbenannt worden. Die vorhandenen englischen
  displayName-Angaben koennen fuer die Diagnosepraesentation genutzt
  werden. Dokumentierte Schnittstellennamen und Benutzerbezeichner
  bleiben unveraendert. Keine Aenderung der Builtin-Typpruefung.

Darstellungsvertrag (Entwurfsentscheidung fuer V0.5.6):

1. Englische Benutzertexte, konsistent in amerikanischem Englisch.
   Kurze, sachliche Saetze, Satzanfang gross, abschliessender Punkt.
   Keine vorangestellten Schweregrade (`Error:`, `Warning:`): Sie sind
   eigenstaendige Diagnoseattribute. Kontextbezeichnungen in der
   Projektuebersicht bleiben als kompakte Zusaetze erkennbar.
2. Erwartungsfehler bevorzugt `Expected X.` bzw.
   `Expected X, but got Y.` wenn der tatsaechliche Wert bekannt und
   hilfreich ist. Fehlende Informationen nicht erfinden. Parsertexte
   koennen den benoetigten syntaktischen Kontext benennen.
3. Unbekannte Namen `Unknown identifier 'X'.`, `Unknown type 'T'.`.
   Bezeichner, Dateinamen und einzelne zitierte Token mit einfachen
   ASCII-Anfuehrungszeichen; Typangaben wie FIXED(31), REF INV STRUCT[]
   und PEARL-Schluesselwoerter in ihrer gewohnten Schreibweise.
   Kein Markdown in Diagnosen. Originalquelltext, Namen und Pfade
   nicht uebersetzen oder kanonisieren.
4. Einheitliche Terminologie entsprechend V0.5.5: identifier, variable,
   constant, structure component, array, parameter (formal), argument
   (actual), result type, assignment protection, passed by identification.
   Parameter-/Argumentnummern fuer Benutzer ab 1. Bei CALL und
   Funktionsausdruecken dieselbe Form, z.B. `Argument 2 ('Count') of
   'Work': expected FIXED(31), but got FLOAT(55).` Typnamen, vorhandene
   Parameternamen und Praezisionsangaben erhalten.
5. Fehler benennen die verletzte Regel. Warnungen benennen das Risiko,
   ohne Gewissheit vorzutäuschen. Beispiele: `Symbol 'X' is unused.`;
   `Variable 'X' is written but never read.`; `Variable 'X' is read but
   never written.`; `Assignment: expected FIXED(15), but got CHAR(10).`
   `Expected ';'.` Die Textbeispiele sind Sollformulierungen, keine
   bereits geaenderten Meldungen.
6. RTOS-UH-spezifische Einschraenkungen weiterhin ausdruecklich benennen,
   wenn sie die Diagnose begruenden. Nicht unterstuetzte Sprachmerkmale
   von Grenzen der eigenen Analyse unterscheiden; keine fachlichen
   Aussagen stillschweigend verschaerfen oder abschwaechen. Diagnostische
   Erklaerungen fuer Schutzverlust, NIL-Dereferenzierung, Zeichenverlust
   und aehnliche Risiken nicht zugunsten der Kuerze entfernen.
7. Related-Information-Texte und projektweite Herkunftszusaetze ebenfalls
   uebersetzen. Keine neuen Zusatzorte in dieser Version. Die bereits
   vorhandene Unterscheidung zwischen benannten und anonymen STRUCT-Typen
   in diagnosticTypeName erhalten. Gemeinsame, rein darstellende Helfer
   nur bei echtem Bedarf einfuehren; die Diagnoseformatierung darf keine
   Abhaengigkeit von LSP oder Markdown-DocumentationProvidern bekommen.

Diagnoseidentitaet und V0.5.7:

Die 141 semantischen Codes existieren intern, werden aber nicht vollstaendig
an den Editor weitergegeben. `Validator.addSemanticDiagnostics()` uebernimmt
heute nur `semantic.unused-symbol`, `semantic.overlapping-case-alternative`
und `semantic.redundant-case-selection`. Related Locations werden dort nur
fuer die beiden CASE-Kategorien uebernommen. `preproc.unused-macro` wird
separat gesetzt. Zahlreiche lexikalische, syntaktische und Praeprozessor-
Diagnosen haben noch keinen Code. Die projektweite Unused-Konsolidierung
nutzt bereits Code, Deklarationsort und Symbolidentitaet, nicht den Meldungstext.
In der allgemeinen projektweiten Gruppierung ist allerdings das vollstaendige
LSP-Diagnostic-Objekt einschliesslich message der Gruppierungsschluessel.
Unterschiedliche fachliche Meldungen daher nicht versehentlich gleichlautend
machen; Konsolidierungs- und Include-Tests entsprechend pruefen.

V0.5.6 behaelt bestehende Codes und deren Weitergabe unveraendert. Die
vollstaendige Codeweitergabe und die Vergabe stabiler Codes fuer bisher
unbenannte Kategorien werden als separate Voraussetzung fuer V0.5.7
behandelt. Keine Unterdrueckung durch Vergleich lokalisierter Meldungstexte.

Regression und Abnahme:

- Bestehende Tests mit deutschen Solltexten gezielt aktualisieren, dabei
  Tests auf Code, Schweregrad, Position und fachliche Details nicht
  abschwaechen. Repraesentative englische Solltexte einschliesslich
  Parameterpositionen, Typen und Related Locations pruefen. Transport-
  Paritaet der fertigen Texte und LSP-Kontextzusammenfassung absichern.
- Vergleich vor/nach den Textaenderungen auf allen nichttextuellen
  Diagnoseattributen (einschliesslich Reihenfolge, Code, Schweregrad,
  Tags, Source-Positionen, Include-Identitaet und vorhandener Related
  Locations); nur die jeweiligen Meldungstexte aus diesem Vergleich
  entfernen. Textqualitaet separat pruefen. Die unveraenderten Erwartungen
  der Originalcompilerproben bleiben bestehen.
- HTTP-Hauptmodul mit Includes separat pruefen. Referenz aus V0.5.5:
  0 Fehler, 195 Warnungen, 150 Hinweise; davon 145 Warnungen mit
  semantic.unused-symbol, eine mit semantic.redundant-case-selection,
  49 Warnungen und 150 Hinweise ohne publizierten Code. Das ist nicht
  der projektweit konsolidierte VS-Code-Diagnosebestand.
- Regulärer Build, Tests und praktische Pruefung im Editor. Der bisherige
  lokale Transpile-Hook ist kein Ersatz fuer den vollstaendigen Build.

Paketplanung:

01. Bestandsaufnahme und Darstellungskontrakt (nur Architektur).
02. Lexer, externer/interner Praeprozessor, gemeinsame Parser-Helfer,
    MODULE- und SYSTEM-Parser.
03. PROBLEM-Parser: Deklarationen, Typen, Ausdruecke und Anweisungen.
04. Semantische Grundmeldungen, Deklarationen, Typen, Ausdruecke und
    Parameter-/Referenztransfers (insbesondere SemanticAnalysisState).
05. Spezialisierte semantische Pruefungen: I/O, Tasking, Synchronisation,
    Modul-/Compilersteuerung, Shell, Labels, Verwendungsdiagnosen und
    verbleibende Resolvertexte.
06. Validator, LSP-Kontextzusaetze und provideruebergreifende
    Transport-/Publikationsregressionen.
07. Gesamtpruefung, Originalcompiler-Regressionsbestand und praktische
    Erprobung am getrennten HTTP-Server; README und Abschluss.

Paket 01 aendert ausschliesslich ARCHITECTURE.md. Keine produktiven
Aenderungen, kein neuer Testlauf; alle Messwerte sind Bestandsdaten.

V0.5.6 Paket 02 - lexikalische, Praeprozessor- und allgemeine Parserdiagnosen
----------------------------------------------------------------------------

Die Terminologie aus V0.5.5 ist verbindlich auch fuer Diagnosen: `parameter`
bezeichnet den Formalparameter, `argument` den Aktualparameter, `result type`
den deklarierten Ergebnistyp, `assignment protection` den Zuweisungsschutz.
`identifier`, `structure component`, `constant`, `variable`, `array`,
`procedure` und `function` folgen der Hover-Dokumentation. Die vorhandenen
englischen Builtin-Anzeigenamen werden bei der spaeteren semantischen
Textueberarbeitung beruecksichtigt. Keine Abhaengigkeit von Markdown-Providern.

Die unteren Compilerschichten waren bereits weitgehend englischsprachig.
Passende Texte bleiben unveraendert. Paket 02 vereinheitlicht Erwartungsfehler
(Artikel, numeric literal, floating-point literal), Zahlenbereiche, Schreibweise
von Schluesselwoertern, Compilersteuerungs- und SYSTEM-Meldungen. Die beiden
Praeprozessorphasen bleiben am jeweiligen Direktivenamen (#include / #INCLUDE)
erkennbar; fehlende Dateien und maximale Verschachtelung werden parallel
formuliert. Makronamen, Pfade und Quelltexttoken bleiben unveraendert.
Die Meldung zur unzulaessigen Direktive im aktiven schaltbaren Kommentar
verwendet keine interne Payload-Terminologie mehr. Die Diagnose fuer einen
unbekannten externen Praeprozessorbefehl erhaelt einen abschliessenden Punkt.

Ausschliesslich Meldungstexte an ihren Erzeugungsstellen und entsprechende
Solltexte in Tests geaendert. Keine neuen Diagnosecodes, keine Aenderung von
Schweregraden, Quelltextpositionen, Recovery, Lexer- oder Praeprozessorlogik,
AST oder Transportformat. Gemeinsame ParserBase-Texte wirken auch im
PROBLEM-Teil; dessen spezifische Meldungen folgen in Paket 03. Unused-Makros
werden im Validator erzeugt und folgen im vorgesehenen spaeteren Paket.

`diagnosticPresentation.test.ts` prueft konkrete Texte, Schweregrade,
physische Positionen, Codes, Tags und Transportparitaet. Sechs zusaetzlich
vor/nach verglichene fehlerhafte Quelltexte ergeben 17 Diagnosen, davon 14
mit geaendertem Text; alle nichttextuellen Attribute sind identisch.
HTTP-Hauptmodul: 0 Fehler, 195 Warnungen, 150 Hinweise, alle Diagnosedaten
bytegenau unveraendert (keine einschlaegigen Syntax-/Praeprozessorfehler).
Erweiterter Testlauf: 587 bestanden, eine Testsuite wegen fehlendem
vscode-languageserver-textdocument nicht ausfuehrbar. Vier neue Tests
auf dem Schlussstand bestanden; vergleichender TypeScript-Typecheck
unveraendert. Regulärer Build weiterhin in der vollstaendigen lokalen
Entwicklungsumgebung zu bestaetigen. Keine Aenderung der package.json.

V0.5.6 Paket 03 - spezifische PROBLEM-Parserdiagnosen
----------------------------------------------------

Alle 81 produktiven TypeScript-Dateien unter parser/problem geprueft.
Die spezifischen Syntaxmeldungen verwenden englische Formulierungen und
Terminologie aus dem gemeinsamen Hover-/Diagnosekontrakt. `parameter`
bezeichnet den Formalparameter; `argument` die Aufrufargumente. Bei
syntaktisch noch nicht klassifizierten Namenssuffixen wird bewusst von
`argument or index list` gesprochen. Die DCL-/SPC-DATION-Meldungen verwenden
dieselben Bezeichnungen fuer Transferarten und Klassen. Erwartungsfehler,
Initialwerte, Kontrollstrukturen und I/O-Meldungen sprachlich vereinheitlicht.
Die Hinweise auf RTOS-UH-Einschraenkungen bleiben fachlich erhalten,
einschliesslich negativer SHIFT-Abstaende, fuehrendem Plus bei FLOAT-/
DURATION-Initialwerten, bedingter IF-Ausdruecke und READ/WRITE-BY-Optionen.
Vergleichshinweis bei '=' und Syntaxbeispiel fuer RETURN bleiben erhalten.

Nur Meldungstexte in 55 produktiven Parserdateien und Solltexte/Tests
geaendert. Keine Parserlogik, Recovery, AST-Struktur, Semantik,
Diagnosecodes, Schweregrade, Positionen oder Transportversionen geaendert.
Vier weitere Tests in diagnosticPresentation.test.ts pruefen konkrete
englische Texte, physische Anker, Schweregrad und Transportparitaet.
Die noch deutschen semantischen Meldungen bleiben bis Paket 04/05 bestehen.

Zwoelf fehlerhafte Quelltexte vor/nach verglichen: 44 Diagnosen insgesamt,
20 geaenderte Texte, alle nichttextuellen Attribute identisch.
HTTP-Hauptmodul: 0 Fehler, 195 Warnungen, 150 Hinweise. Genau 16
Semikolon-Warnungen sprachlich geaendert; sonstige Diagnosedaten identisch.
Erweiterter Lauf ueber 147 Testdateien: 1510 bestanden, vier alte
Solltexte anschliessend korrigiert und erfolgreich nachgetestet, eine
bestehende Testsuite wegen fehlendem vscode-languageserver-textdocument
blockiert. Gezielter Nachtest: 32/32; abschliessender PROBLEM-Parser- und
DiagnosticPresentation-Lauf: 152/152; abschliessender SHIFT-Nachtest: 23/23
(die Testlaeufe ueberlappen und werden nicht addiert). Vergleichender
TypeScript-Typecheck unveraendert; regulaerer Build in vollstaendiger
lokaler Entwicklungsumgebung noch zu bestaetigen. Keine package.json-
Aenderung. HTTP-Quelltext bleibt getrennt.

V0.5.6 Paket 04 - semantische Grundmeldungen
------------------------------------------

Die zentralen Meldungen in SemanticAnalysisState fuer Deklarationen und
Spezifikationen, Typen, Initialisierungen, Ausdruecke, Operatoren,
Zuweisungen, Parameter und Referenztransfers sowie die CASE- und
Zeitkonstantendiagnosen verwenden den englischen Darstellungsvertrag.
Related-Information-Texte dieser Kategorien sind ebenfalls uebersetzt.
Die bestehende Unterscheidung benannter/anonymer STRUCT-Typen sowie
Praezisionen, Dimensionen und Quelltextnamen bleiben erhalten. Die
Warnungen zu NIL, INV-Schutzverlust und CHAR-Kuerzung benennen weiterhin
das jeweilige Risiko. Spezialisierte I/O-, Tasking-, Synchronisations-,
Modul-/Compilersteuerungs-, Shell-, Label- und Verwendungsdiagnosen
folgen in Paket 05; Validator-/Publikationstexte in Paket 06.

CALL und Funktionsausdruecke verwenden dieselben Bezeichnungen fuer
Argumente, vorhandene Parameternamen und Typkonflikte. Bei Builtins wird
in IDENT-Diagnosen die vorhandene englische displayName-Angabe (sonst
name) ausschliesslich zur Darstellung herangezogen, wie bei Hover und
Signature Help; Katalogidentitaet, dokumentierte Schnittstellennamen,
Parameterpruefung und Transport bleiben unveraendert. builtinExpectedArity
liefert englische Alternativen und Mindestanzahlen.

RETURN-Diagnosen erhalten die bereits im SemanticAnalyzer vorhandenen
Soll- und Ist-Typen bzw. NIL als zusaetzliche Darstellungsinformation.
Bei identischer Darstellung zweier inkompatibler Typen wird stattdessen
allgemein die Inkompatibilitaet mit dem Ergebnistyp benannt. Keine erneute
Typaufloesung im LSP, keine Aenderung der Kompatibilitaetspruefungen oder
Diagnoseanker. diagnosticTypeName bleibt die bestehende Formatierungs-
quelle; kein neuer Diagnosekatalog und keine Abhaengigkeit von Markdown.

Regression: 13 gezielt fehlerhafte Quelltexte vor/nach verglichen, 68
publizierte Diagnosen (35 Haupttexte geaendert) sowie 67 interne semantische
Diagnosen (35 Haupttexte geaendert). Alle nichttextuellen Attribute
(einschliesslich interner Codes, Related Locations und Reihenfolge)
identisch; beide Staende mit vollstaendigem AnalysisResult-Roundtrip
geprueft. Vier weitere Tests in diagnosticPresentation.test.ts sowie
konkrete CASE-Related-Information-Erwartungen. Breiter semantischer Lauf:
925 von 928 bestanden, drei alte Solltexte anschliessend korrigiert und
nachgetestet. Abschliessender gezielter Lauf: 143/143 bestanden (ueberlappt
mit dem breiten Lauf). HTTP-Hauptmodul: 0 Fehler, 195 Warnungen, 150
Hinweise; 20 Warnungstexte geaendert (13 CHAR-Kuerzungen, sechs INV-
Schutzverlustwarnungen, eine ALT-Warnung); alle nichttextuellen publizierten
Attribute unveraendert. Vergleichender TypeScript-Typecheck ohne neue
Meldungen (nur verschobene Zeilenangaben durch ergaenzte Tests). Voller
regulaerer Build bleibt wegen fehlender npm-Abhaengigkeiten ungeprueft.
Keine Aenderung der Transportversionen oder package.json; HTTP-Quelltext
bleibt getrennt.

V0.5.6 Paket 05 - spezialisierte semantische Meldungen
----------------------------------------------------

Die verbleibenden spezialisierten semantischen Meldungen sind an ihren
Entstehungsstellen englisch formuliert: BASIC-/binaere/formattierte I/O,
DATION-Steuerung, I/O-Segmente, FORMAT-Zuordnung, TASK und INTERRUPT,
SEMA/BOLT/PRESET, SYSTEM-Spezifikationen, Compiler-/Modulsteuerung,
Shell-Prozeduren, Labels und Symbolverwendung. Auch die Related Locations
in diesen Bereichen sind uebersetzt. RTOS-UH-Einschraenkungen und Risiken
bleiben erhalten; keine nachtraegliche Uebersetzung oder Textfilterung.
FORMAT-Konflikte zeigen weiterhin den vollstaendigen vorhandenen
Selektorpfad, aber PEARL-Typnamen (FIXED, CHAR, BIT usw.) statt interner
Enum-Schreibweisen. Compilersteuerungs-Duplikate benennen die Anweisung
statt des AST-Kind-Namens; der Vergleichsschluessel bleibt unveraendert.
Symbolverwendungsdiagnosen unterscheiden weiterhin exakt die drei Codes
UnusedSymbol, WrittenButNeverRead und ReadButNeverWritten. Die jeweiligen
Tags und die bisherige Weitergabe der Codes sind unveraendert. Die
Erfassung der Zugriffe und die projektweite Verwendungszusammenfuehrung
bleiben unveraendert. Makro-Unused und Inaktivitaetshinweise entstehen im
Validator, Kontextzusatztexte in der Publikation; diese folgen in Paket 06.

Regression: elf gezielt fehlerhafte Quelltexte vor/nach verglichen,
68 publizierte Diagnosen (66 Haupttexte geaendert) und 66 interne
semantische Diagnosen (alle Haupttexte geaendert). Alle nichttextuellen
Attribute, einschliesslich interner Codes, Related Locations und Reihenfolge,
identisch; beide Staende mit vollstaendigem AnalysisResult-Roundtrip
geprueft. Vier weitere Tests in diagnosticPresentation.test.ts pruefen
Symbolverwendungsdiagnosen (Codes/Tags), Tasking, I/O und PRESET samt
Quelltextankern und Transportparitaet: 16/16 Tests dieser Suite bestanden.
Erweiterter Lauf ueber Semantik, Validierung und vier LSP-Diagnostiksuiten:
1144/1148 bestanden; vier LSP-Suiten wegen fehlender VS-Code-Abhaengigkeiten
blockiert. Die vier neuen Tests wurden separat nachgetestet; Testlaeufe
ueberlappen. HTTP-Hauptmodul: 0 Fehler, 195 Warnungen, 150 Hinweise;
159 Warnungstexte geaendert (145 unbenutzte Symbole, 14 nur beschriebene
Variablen), alle nichttextuellen publizierten Attribute identisch.
Vergleichender TypeScript-Typecheck ohne neue Meldungen. Regulaerer Build
in vollstaendiger lokaler Entwicklungsumgebung noch zu bestaetigen.
Keine Aenderung von Pruefregeln, Diagnosecodes, Transportversionen oder
package.json. HTTP-Quelltext bleibt getrennt.

V0.5.6 Paket 06 - Validator und LSP-Diagnostik
----------------------------------------------

Die verbleibenden Diagnosetexte werden direkt an ihrer Entstehungsstelle
englisch formuliert. Der Validator verwendet "Macro '<name>' is unused.",
"Inactive code (preprocessor)." und "Inactive code (compiler).".
DiagnosticPublicationManager verwendet "(1 context)" bzw. "(n contexts)"
und "Affected contexts: ..." fuer die bestehende Herkunftsinformation.
Die Herkunftsnamen selbst (Dateinamen, Include-Nummern) bleiben unveraendert.
DiagnosticMapper sowie die Transportimplementierung benoetigen keine
Aenderung. Weder die Gruppierung, Kontextauswahl, projektweite Unused-
Behandlung noch die Inaktivitaetsmarkierung werden geaendert. Keine
Textfilterung; Codes, Tags, Schweregrade, Positionen, Related Locations und
IncludeOccurrenceIds bleiben erhalten. Die vollstaendige Weitergabe der
semantischen Diagnosecodes und die konfigurierbare Unterdrueckung bleiben
V0.5.7 vorbehalten. Andere UI-Texte (z.B. die Include-Kontext-Auswahl) sind
nicht Teil dieser Diagnoseueberarbeitung.

Regression: 125/125 gezielte Compiler-, Praeprozessor-, Verwendungs- und
DiagnosticPresentation-Tests bestanden. Neuer Test fuer Makro-Unused und
beide Inaktivitaetshinweise mit exakten Codes/Tags/Ankern und vollstaendigem
AnalysisResult-Roundtrip. Drei gezielte Vergleichsprogramme ergeben acht
publizierte Diagnosen (sechs Haupttexte geaendert), zwei interne semantische
Diagnosen unveraendert; alle nichttextuellen Attribute identisch, beide
Staende einschliesslich Transport-Roundtrip. Zwei Publikations-/CrossUnit-
Unused-Suiten: 38/38 mit einem ausschliesslich ausserhalb des Repositories
verwendeten Testadapter fuer die numerischen LSP-Enum-Konstanten bestanden.
Ohne Adapter sind die vier LSP-Diagnostiksuiten wegen fehlender VS-Code-
Abhaengigkeiten nicht ausfuehrbar; der regulaere Build und der volle
Integrationstest bleiben lokal zu bestaetigen. HTTP-Hauptmodul: 0 Fehler,
195 Warnungen, 150 Hinweise; exakt 150 Haupttexte geaendert (inaktiver
Compilercode), alle uebrigen Diagnosedaten identisch. Vergleichender
TypeScript-Typecheck bytegenau unveraendert. Keine Aenderung an Semantik,
Transportversionen, Diagnosecodes oder package.json; HTTP-Quelltext bleibt
getrennt. Die abschliessende repositoryweite Pruefung folgt in Paket 07.

V0.5.6 Paket 07 - Gesamtpruefung und Abschluss
----------------------------------------------

Die englische Diagnosepraesentation ist abgeschlossen. Die verbindliche
Terminologie bleibt dieselbe wie fuer Hover und Signature Help. Quelltext-
bezeichner, Dateinamen, Literale und sonstige vom Anwender stammende Werte
werden nicht uebersetzt. Eine statische Stichwortpruefung der String- und
Template-Fragmente in 532 produktiven Server-TS-Dateien (10672 Fragmente vor
Schlusskorrektur) ergab ausschliesslich interne synthetische Builtin-
Parameternamen mit englischen Anzeigenamen und die Beschriftung der
Include-Kontext-Auswahl als deutsche Treffer. Die Auswahl ist kein Teil
der Diagnosepraesentation. Dies ist eine Quelltextpruefung, kein Beweis
fuer alle moeglichen dynamisch erzeugten Texte.

Die abschliessende Typdarstellung beseitigt die irrefuehrende Ausgabe
"expected REF PROCEDURE, but got REF PROCEDURE" bei unterschiedlichen
Prozedursignaturen. diagnosticTypeName() zeigt PROC/PROC_C, Parametertypen,
INV, IDENT und RETURNS in derselben Notation wie der Hover, ausserdem DUR
und die kompakte Arraydimension bei Untergrenze 1. Die bestehende
Aufloesung skalarer Aliasnamen und Erhaltung benannter zusammengesetzter
Typen fuer Diagnosen bleibt unveraendert. Dies ist keine Aenderung der
Typkompatibilitaet oder der Bindungsentscheidung. Die semantische Schicht
bleibt unabhaengig von DocumentationProvidern. Die Solltexte der
Regressionstests wurden entsprechend angepasst. Neue Tests pruefen
Typkonflikte, benutzereigene Bezeichner sowie interne und veroeffentlichte
Related Locations einschliesslich AnalysisResult-Roundtrip.

HTTP-Hauptmodul: 0 Fehler, 195 Warnungen, 150 Hinweise. Alle 345 Haupttexte
sind gegenueber V0.5.5 geaendert; Codes, Schweregrade, Positionen, Tags,
Include-Kontexte und Zusatzpositionen unveraendert. Gegenueber Paket 06
ist die komplette publizierte Diagnoseliste bytegenau identisch. HTTP-
Quelltext bleibt getrennt. README ergaenzt die Bedienerdokumentation.

Regression: 50 gezielt fehlerhafte Quelltexte gegen V0.5.5 verglichen,
221 publizierte Diagnosen (217 Haupttexte geaendert), 174 interne
semantische Diagnosen (alle Haupttexte geaendert). Alle geprueften
nichttextuellen Attribute identisch; beide Staende einschliesslich
AnalysisResult-Roundtrip. HTTP-Analyse ebenfalls vor/nach Transport
identisch und gegen V0.5.5 ohne nichttextuelle Unterschiede.
Repositoryweiter Lauf ueber 221 Testdateien: 1865 bestanden, 30 wegen
fehlender VS-Code-Abhaengigkeiten blockiert, ein alter Array-Solltext
fehlgeschlagen und anschliessend korrigiert. Abschliessender gezielter
Lauf ueber DiagnosticPresentation und DiagnosticNamedStructureTypes:
23/23 bestanden; 38/38 Publikations-/CrossUnit-Tests mit externem
LSP-Enum-Testadapter bestanden. Die gezielten Laeufe ueberlappen den
repositoryweiten Lauf und werden nicht addiert. Vergleichender TypeScript-
Check ohne neue Meldungen (zwei bestehende Meldungen lediglich um die
neu eingefuegten Zeilen verschoben). Regulaerer Build und vollstaendiger
Testlauf mit Originalabhaengigkeiten bleiben lokal zu bestaetigen.
Keine Aenderung von Pruefregeln, Diagnosecodes, Transportversionen oder
package.json. V0.5.7: stabile Diagnosecodes durchgaengig weitergeben und
gezielte Unterdrueckung getrennt von der Compileranalyse entwerfen.

### Runde 12: Originalmessungen zur Operatoraufloesung (nach V0.5.6)

Am 04.12.2026 wurden alle 24 vorbereiteten OPERATOR12-Proben mit
PowerPC-RTOS-PEARL90-16.7-M (CO=NO) kompiliert. Die zurueckgegebenen
P-Dateien sind bytegenau identisch; die LP-Dateien werden unveraendert
archiviert. MEASURED-RESULTS.md dokumentiert Fehlerzeilen, Interpretation
und den Vergleich mit dem rekonstruierten V0.5.6-Schlussstand. P20 und
P22 brachen ab; nur die primaere Fehlerzeile ist Vergleichsziel, alle
Recovery-Marker bleiben erhalten. Die neue Testsuite erhaelt aktuelle
Diagnosecodes, Bindungen und Transportidentitaeten getrennt von den
gemessenen Originalerwartungen. 173 Originalprogramme, 28 offene
Abweichungen (20 neu, acht aus OPERATOR11). Alle vier Originalproben-
Testsuiten zusammen: 182/182 Tests bestanden, einschliesslich expliziter
OPEN-Faelle. Bestehen bedeutet nicht, dass die Abweichungen behoben sind.

Die bisher provisorische Rangentscheidung in operatorOverloadResolver.ts
ist fuer die vermessenen Faelle widerlegt. P00-P03 zeigen FIXED-Klassen
1..15 und 16..31; P04-P09 und P16-P17 sprechen anhand der Resultatzeugen
fuer die zuerst deklarierte typgleiche Ueberladung. P12-P15 trennen
Auswahl von IDENT/INV-Transferpruefung: Die spaetere Deklaration rettet
einen fehlerhaften Transfer nicht. P10 zeigt Alias-Identitaet desselben
benannten STRUCT-Ursprungstyps, nicht strukturelle Gleichheit beliebiger
Typen; P11 weist auch separat anonyme STRUCT-Typen zurueck und zeigt
zusaetzlich einen RETURN-Fehler. P18 bestaetigt FLOAT(24)/FLOAT(53)
in beiden Richtungen, P19 exakte CHAR-/BIT-Laengen in den getesteten
Faellen. P20/P21 bestaetigen das Verbot von REF INV als Operatorresultat
und die erlaubte schreibbare REF-Kontrolle. P22 verbietet monadisches
Plus; P23 bestaetigt die weiteren Vergleichsaliasse.

Folgerung fuer die spaetere Korrektur: Eigene Operator-Typmatch-Regel
statt allgemeiner PROC-Wertkonversionsrangfolge; Typursprungsidentitaet
fuer zusammengesetzte Typen erhalten; Auswahl nach gemessener Reihenfolge
vor Transferpruefung; genau den gewaehlten Kandidaten validieren und
Bindungs-/Aufruffakten aus dieser Entscheidung ableiten. Intrinsische
Operatoren, Sichtbarkeitsregeln und gewoehnliche PROC-Transfers nicht
pauschal veraendern. Scope-uebergreifende Auswahl, weitere monadische
Operatoren und nicht vermessene Typfamilien bleiben offen. P11 gesondert
untersuchen, keine globale STRUCT-Kompatibilitaetsaenderung aus dieser
isolierten Probe. Die 28 offenen Faelle sind keine akzeptierten
Sprachabweichungen. Die produktive Korrektur bleibt einem eigenen Paket
vorbehalten; dieses Messpaket aendert weder Semantik noch Diagnostik,
Transport oder package.json. HTTP-Quelltext bleibt getrennt.

### V0.5.8, Paket 01: Eigenstaendige skalare Operator-Typuebereinstimmung

V0.5.8 wird auf Wunsch vor V0.5.7 umgesetzt, auf dem rekonstruierten
V0.5.6-Schlussstand einschliesslich Runde-12-Messpaket. package.json
bleibt unveraendert. Die Diagnoseunterdrueckung ist ein getrenntes
Vorhaben.

operatorOperandTypeComparison.ts kapselt die vermessenen skalaren
Operator-Typregeln. FIXED(1..15) und FIXED(16..31) bilden je eine Klasse;
CHAR und BIT verlangen gleiche effektive Laenge. FLOAT(24)/FLOAT(53)
matchen in beiden Richtungen (P18); die Verallgemeinerung auf gleiche
FLOAT-Typfamilie ist vorlaeufig. Andere Praezisionen, gemischte Familien
(insbesondere FIXED als FLOAT-Aktualoperand), REF-Formale und weitere
Typfamilien sind dadurch nicht neu vermessen. Nicht erfasste Kombinationen
liefern undefined und behalten die bisherige Kompatibilitaetspruefung.
Der Matcher bekommt bereits aufgeloeste Typen und kann das Ziel einer
getypten REF fuer einen Nicht-REF-Formaltyp beruecksichtigen; keine
mehrfache Dereferenzierung und keine Aenderung gespeicherter Typen.
Die effektiven Defaultlaengen stammen aus semanticTypeComparison.

operatorOverloadResolver verwendet den Matcher vor der bisherigen
Rangentscheidung. procedureActualParameterValidator verwendet denselben
Matcher bei Operator-VALUE-Operanden statt der normalen Wertkonversion,
damit ein Klassenmatch nicht nachtraeglich an der Praezisionsverengung
scheitert. Ein explizites OperatorOperandValidation-Argument kapselt
auch die schon vorhandene operatorbezogene temporaere IDENT-Speicherregel.
Normale CALL-/Funktionsargumente, Zuweisungen und RETURN verwenden
unveraendert ihre bisherige Kompatibilitaet. REF- und IDENT-Transfers,
Schutzpruefungen, Seiteneffektfreiheit der Kandidatenproben, intrinsische
Operatoren sowie die bisherige Rang- und Sichtbarkeitsentscheidung
bleiben unveraendert. Insbesondere ist ein Klassenmatch bei IDENT noch
kein empirisch nachgewiesener IDENT-Transfer unterschiedlicher Breiten.
Die Auswahl vor Transferpruefung folgt in spaeteren Paketen; die alte
Rangfolge ist kein angestrebtes RTOS-UH-Endverhalten.

OPERATOR12: P01-P03, P18-P19 stimmen nun mit den Originalfehlerzeilen
ueberein. P04/P05 bleiben OPEN: Die bisherige Rangentscheidung erzeugt
bei gleichrangigen Klassenkandidaten nun weitere Mehrdeutigkeiten.
OPERATOR11: O06/O08 stimmen nun ueberein. O33/O34 erreichen ebenfalls
die Originalfehlerzeile, weil die andere FIXED-Klasse nicht mehr als
Ausweichkandidat verwendet wird; die korrekte Auswahl und anschliessende
IDENT-/INV-Diagnostik sind weiterhin offen. O09 hat weiterhin dieselbe
Fehlerzeile wie der Originalcompiler, nun aber eine vorlaeufige Bindung
an den anonymen STRUCT-Kandidaten mit nachfolgendem Zuweisungsfehler;
diese Bindung ist in Paket 02 zu pruefen, nicht als bestaetigt anzusehen.
Die historischen LP-/P-Dateien, MEASURED-RESULTS.md und LSP-BASELINE.md
bleiben unveraendert. Aktuelle offene Fehlerzeilenabweichungen: 19
(4 OPERATOR11, 15 OPERATOR12), zuvor 28. Fehlerzeilengleichheit allein
beweist keine korrekte Auswahl oder Bindung.

Regression: gezielter Lauf mit 273/273 Tests (alle vier Originalproben-
Testsuiten, skalare Typklassen, normale PROC-/IDENT-/VALUE-Transfers,
Operatorbindungen, Aufrufindex, Call Hierarchy, Call-Transport). Neue
Tests pruefen alle 31x31 gueltigen FIXED-Praezisionspaare, Defaults,
FLOAT, CHAR/BIT, REF-Grenzen, Aliasaufloesung und die Abgrenzung gegen
normale PROC- und Zuweisungskompatibilitaet. Breiter paralleler Lauf
wegen Zeitlimit abgebrochen, nicht als vollstaendig bestanden gewertet.
Vergleichender TypeScript-Check exakt unveraendert (1118 Meldungszeilen,
fehlende npm-Abhaengigkeiten); regulaerer Build bleibt lokal zu bestaetigen.
HTTP-Hauptmodul separat analysiert: 0 Fehler, 195 Warnungen, 150 Hinweise,
52 Operatorbindungen, 918 Aufrufstellen. Alle verglichenen Diagnosen,
Bindungen und Aufruffakten bytegenau unveraendert, jeweils auch vor/nach
AnalysisResult-Transport. Keine neuen Diagnosecodes, Transportversionen
oder Aenderungen am HTTP-Quelltext.

### V0.5.8, Paket 02: STRUCT-Ursprungsidentitaet bei Operatoren

P10 und O13 bestaetigen, dass TYPE-Aliase (auch Alias-Ketten) denselben
STRUCT-Ursprung bezeichnen. P11 weist separat deklarierte anonyme
STRUCTs trotz identischen Layouts als Operatoroperanden zurueck und
meldet einen RETURN-Fehler fuer den anonymen Formaltyp bei benanntem
Resultattyp. Die STRUCT-Ursprungsidentitaet wird deshalb explizit durch
StructType.origin (SourceValue des expandierten STRUCT-Schluesselworts)
festgehalten. Sie bleibt auch bei erneuter Aufloesung desselben AST-Knotens
stabil. Unterschiedliche Ausfuehrungen derselben INCLUDE-Datei bleiben
getrennt; physische Positionen oder Typnamen sind keine Identitaeten.
Synthetische Typen ohne Quellursprung haben nur ihre Objektidentitaet.
Die bestehende TYPE-Aufloesung fuehrt Alias-Ketten zum Ursprungstyp,
ohne die deklarierten Typen oder Typaliasnamen zu ersetzen.

matchOperatorStructureOperand in operatorOperandTypeComparison prueft
aufgeloeste Nicht-REF-STRUCT-Formale und direkte bzw. einmal implizit
dereferenzierte STRUCT-Aktualtypen. operatorOverloadResolver verwendet
es vor der weiterhin vorlaeufigen Rangentscheidung; der gemeinsame
Parameterpruefer verwendet es ausschliesslich im Operatorkontext fuer
VALUE und IDENT. Die in P11 gemessene Ergebnisregel wird fuer STRUCT-
RETURN innerhalb eines Operators ebenfalls angewendet (Rumpfzuordnung
ueber enclosingCallableBody). Sie ist keine allgemeine neue RETURN-
Regel fuer PROC. REF-Formale, REF-Transfers, Arrays, allgemeine
semanticTypeEquals, Zuweisungen und normale PROC-VALUE-/IDENT-Pruefungen
bleiben unveraendert. Keine Verallgemeinerung auf ungemessene Typfamilien
oder REF-Resultate. Auch die bisherige REF-INIT-Regel fuer verschieden
benannte Aliasziele bleibt unangetastet; dieses Paket trifft darueber
keine neue Aussage zur Originalcompilerkompatibilitaet.

Der STRUCT-Ursprung wird als SourceValue-ID im bestehenden gemeinsamen
Transportgraphen kodiert, nicht als neue Quellposition oder String-ID.
SemanticGraph-Version 9, AnalysisResult-Version 10; AST-Version 4 bleibt.
Server und Worker gemeinsam neu bauen. Synthetische Typen ohne Ursprung
haben keinen origin-Eintrag. Der Roundtrip erhaelt die Identitaet zum
AST-Schluesselwort einschliesslich mehrerer Include-Ausfuehrungen.

P10: Bindungen 22->12, 23->15, Fehler nur 24/25. P11: Fehler 10/15/16,
keine Operatorbindung. O13: Alias akzeptiert und gebunden. O09: keine
vorlaeufige anonyme STRUCT-Bindung mehr; Fehler am Operator statt in der
nachfolgenden Zuweisung. Die Original-Listings und Quellen bleiben
unveraendert. Offene Fehlerzeilenabweichungen: 16 statt 19 (OPERATOR11:
3; OPERATOR12: 13). O33/O34 bleiben trotz Zeilengleichheit hinsichtlich
Auswahl und Transferdiagnostik offen. Skalaralias-Rangfolge, Auswahl
nach Deklarationsreihenfolge und nachgelagerte IDENT/INV-Pruefung folgen
in den dafuer vorgesehenen Paketen. Keine Aenderung der Diagnosecodes.

Regression: gezielte Tests zur STRUCT-Identitaet, Alias-Ketten, REF-
Aktualoperand, VALUE/IDENT, getrennten Include-Ausfuehrungen und
Transportidentitaet; vorhandene Originalproben, normale Transfers,
Aufrufindex und Call Hierarchy. Der erste Lauf auf dem Schlussstand
ergab 100/100, der erweiterte zweite Lauf
263/265 bestandene Tests; zwei Transportpruefungen bleiben wegen
fehlender vscode-languageserver-textdocument-Abhaengigkeit blockiert.
Vergleichender TypeScript-Check exakt unveraendert (1118 Meldungszeilen).
Regulaerer Build bleibt lokal zu bestaetigen. HTTP-Hauptmodul:
0 Fehler, 195 Warnungen, 150 Hinweise, 52 Operatorbindungen und 918
Aufrufstellen; alle verglichenen Diagnosen, Bindungen und Aufruffakten
bytegenau unveraendert, jeweils auch vor/nach AnalysisResult-Transport.
HTTP-Quelltext und package.json bleiben getrennt bzw. unveraendert.

### V0.5.8, Paket 03: Operatorauswahl nach Deklarationsreihenfolge

OPERATOR12/P04-P09 und P16/P17 sowie OPERATOR11/O14/O16/O17
bestaetigen die erste passende Deklaration innerhalb desselben
Sichtbarkeitsbereichs. Weder exakte Praezision, deklarierter
Skalaralias, Resultattyp noch VALUE/IDENT sind Rangmerkmale.
Die bisherige Pareto-Rangbewertung wird entfernt. Der Ergebnis-
typ der ausgewaehlten Deklaration wird unveraendert an den
Ausdruckskontext weitergegeben; dessen Kompatibilitaetspruefung
ist keine weitere Ueberladungsauswahl. Intrinsische Operatoren
haben weiterhin Vorrang.

visibleOperatorOverloads sammelt weiterhin nur sichtbare Kandidaten
im persistenten Environment-Snapshot. Innerhalb jedes Scopes werden
sie in Einfuehrungsreihenfolge geliefert; keine Sortierung nach
physischem Dateinamen oder Offset (INCLUDE-Ausfuehrungen). Fuer
verschachtelte Scopes wird vorlaeufig die bisherige naehere Umgebung
zuerst betrachtet, gefolgt von den sichtbaren aeusseren Scopes in
deren jeweiliger Deklarationsreihenfolge. Diese Prioritaet zwischen
Scopes ist nicht durch OPERATOR12 vermessen. Selbstreferenz,
Sichtbarkeit vor/nach Einfuehrung und die konservative Behandlung
unvollstaendiger sichtbarer Signaturen bleiben erhalten.

operatorOverloadResolver prueft die Typuebereinstimmung ohne Rang.
Bei den vermessenen skalaren/STRUCT-Kombinationen wird nach dem
Typmatch der erste Kandidat geprueft: Eine fehlgeschlagene IDENT-/
INV-Pruefung weicht nicht auf einen spaeteren Kandidaten aus (P12/P14).
Nicht vermessene Typkombinationen (insbesondere REF-Formale,
virtuelle Arrays und DATION) behalten vorlaeufig die alte Transfer-
Eignungspruefung als Teil der Kandidatensuche. Enthaelt eine Signatur
solche Operanden, bleibt auch diese Entscheidung vorlaeufig. Es
wird keine neue REF-Typidentitaets- oder Transferregel postuliert.
Der alte Probe-Kontext ist weiterhin seiteneffektfrei. Bei abgelehnter
vermessener Ueberladung erfolgt derzeit noch die generische Operand-
Fehlermeldung ohne Bindung. Die endgueltige nachgelagerte Diagnose
und Identitaet der abgelehnten Anwendung folgen in Paket 04; die
Aufrufhierarchie zeigt bis dahin keine erfundene Zielkante.
Der Diagnosecode AmbiguousOperator bleibt als bisheriger Code erhalten,
wird aber durch die Operator-Rangentscheidung nicht mehr erzeugt.

OPERATOR12: P04-P09 und P12-P17 stimmen nun mit den Originalfehler-
zeilen ueberein. P04/P05 binden alle sechs Stellen an die erste
Deklaration, P06/P07/P08/P09/P16/P17 ebenso alle Anwendungen.
P12/P14 binden die gueltige Anwendung an die erste Deklaration und
weisen die ungueltige ohne Ausweichen ab. P13/P15 akzeptieren beide
Anwendungen mit der ersten Deklaration. O14 bindet an die erste
Deklaration mit nachfolgendem Zuweisungsfehler; O16/O17 akzeptieren
und binden an die erste Deklaration. Nur P22 (monadisches Plus)
bleibt als Fehlerzeilenabweichung offen: 1 statt 16. Bei P12/P14,
O33/O34 sowie weiteren abgelehnten IDENT/INV-Transfers bleiben die
konkreten Diagnosen und Bindungsentscheidungen fuer Paket 04 offen.
Zeilengleichheit allein bedeutet keine vollstaendige Kompatibilitaet.
Die Original-Listings, Quellen und historischen Messberichte sind
unveraendert; aktualisiert sind die expliziten aktuellen Testbaselines.

Regression: 337/337 Tests bestanden (alle vier Originalproben-Suiten,
Operator-Typen und -Deklarationen, Symbolverwendungen, Navigation,
Aufrufindex, Call Hierarchy und Call-Transport). Neue bzw. angepasste
Tests pruefen Einfuehrungsreihenfolge und Environment-Snapshots,
Verwendungsattribute des ersten Kandidaten, Hover/Definition/Referenzen
und Call Hierarchy bei zwei gleichklassigen INCLUDE-Ausfuehrungen,
jeweils mit Transportpruefungen. Vergleichender TypeScript-Check:
1118 Meldungszeilen unveraendert bis auf verschobene Zeilennummern;
regulaerer Build bleibt wegen fehlender npm-Abhaengigkeiten lokal zu
bestaetigen. HTTP-Hauptmodul: 0 Fehler, 195 Warnungen, 150 Hinweise,
52 Operatorbindungen, 918 Aufrufstellen; alle verglichenen Diagnosen,
Bindungen und Aufruffakten bytegenau unveraendert, jeweils auch vor/nach
AnalysisResult-Transport. Keine Aenderung von Diagnosecodes, Transport-
versionen oder package.json; HTTP-Quelltext bleibt getrennt.

### V0.5.8, Paket 04: Nachgelagerte Operator-Parameterpruefung

Bei den vermessenen skalaren/STRUCT-Typmatches ist die erste passende
Deklaration bereits ausgewaehlt, bevor der produktive Parametervalidator
aufgerufen wird. Keine spekulative Transferpruefung fuer diese Kandidaten,
kein Ausweichen auf spaetere Deklarationen bei IDENT/INV-Fehlern. Der
OperatorOverloadResolver unterscheidet nun bound (erfolgreicher Transfer),
rejected (ausgewaehlte Deklaration, fehlgeschlagener Transfer), inapplicable
(kein geeigneter Kandidat) und die bisherigen Recovery-Faelle. Der
ExpressionTypeResolver bindet auch rejected an die ausgewaehlte Deklaration
und erfasst einen statischen Aufrufversuch mit notAccepted. Er liefert
keinen Ergebnistyp fuer rejected; dadurch werden nachfolgende
Ausdrucks-/Zuweisungsfehler nicht aus einem nur hypothetischen Resultat
abgeleitet. Unbekannte IDENT-Objektklassifikation bleibt konservativ
abgelehnt mit generischer Operanddiagnose. Die konkrete Transferdiagnose
stammt ansonsten genau einmal aus dem bestehenden Parametervalidator.
Nicht vermessene Typkombinationen (REF-Formale, virtuelle Arrays, DATION
usw.) behalten die in Paket 03 beschriebene vorlaeufige Probe-Eignung;
keine neue REF-Regel. Die exakte skalare IDENT-Transferkompatibilitaet
bleibt ebenfalls unveraendert: verschiedene Praezisionen innerhalb einer
Klasse sind als IDENT-Transfer nicht separat vermessen worden.

Ein direktes Funktions- oder Operatorresultat mit geeigneter Typfamilie
kann als geschuetztes temporaeres Operandobjekt identifiziert werden.
Bei einem beschreibbaren IDENT-Formal meldet der Validator stattdessen
INV-Schutzverlust als Fehler (O21: invariantes Objekt, nicht beliebig
adressierbarer Wert). Literale und sonstige berechnete Werte werden
weiterhin nicht als identifizierbare Objekte akzeptiert. REF-Resultate
sind keine solchen temporaeren Objekte. Gewoehnliche PROC-Transfers
bleiben unveraendert. Der SymbolAccessClassifier unterscheidet nun einen
abgelehnten statisch gebundenen Operatorversuch von einem erfolgreichen
Transfer: direkte Operanden werden als Unknown erfasst, nicht als
nachgewiesene Lese-/Schreib-/Adresszugriffe. Bereits konsumierte
REF-Selektorgrenzen behalten ihre bestehende Klassifikation.

Hover, Definition, Referenzen, Document Highlights und Call Hierarchy
verwenden weiterhin die semantische Bindung; die Hierarchie kennzeichnet
abgelehnte Aufrufversuche mit dem vorhandenen notAccepted-Status.
Kein neuer LSP-Provider und keine Transporterweiterung. Die Bindungs-
und Aufrufidentitaet wird auch nach dem Roundtrip geprueft. Insbesondere
P12/P14 sowie O19/O21/O33/O34 erhalten konkrete IDENT/INV-Diagnosen und
die erste passende Bindung. P22 bestaetigt das Verbot monadischer
Plusdeklarationen analog zu O28 (Minus). Der AST bleibt fuer Recovery
und die Parameter-/Rumpfanalyse erhalten; keine Einfuehrung des
Operators in den Index. Intrinsische numerische Vorzeichen bleiben
zulaessig. Andere monadische Symbole bleiben unvermessene Faelle.
TEST11/O10 kombiniert zwei unabhaengig unzulaessige Headermerkmale
(P20/P22); beide Diagnosen werden erzeugt, das abgebrochene Originallisting
wird wie bei OPERATOR11/12 anhand des Primaerfehlers verglichen.

Alle 60 Operatorproben stimmen nun hinsichtlich der Fehlerzeilen (bei
abgebrochenem Original: Primaerfehler) ueberein. Keine offene
Fehlerzeilenabweichung der bisherigen 173 Originalcompilerproben.
Die gemessenen Fehlerzeilen sind kein Nachweis fuer alle ungemessenen
Typkombinationen oder fuer das Laufzeitverhalten. Originalquellen,
Listings und historische Messberichte bleiben unveraendert.

Regression: erweiterter Lauf 499/500 vor Anpassung der expliziten
TEST11/O10-Erwartung; danach 14/14 TEST11-Tests. Der erneute erweiterte
Lauf wurde nach 461 bestandenen Tests durch das Umgebungslimit beendet;
restliche OPERATOR12/TEST11-Suiten separat geprueft. Vergleichender
TypeScript-Check 1118 Meldungszeilen ohne neue Meldungen (Positions-
verschiebungen ausgenommen); regulaerer Build mit npm-Abhaengigkeiten
bleibt lokal zu bestaetigen. HTTP-Hauptmodul: 0 Fehler, 195 Warnungen,
150 Hinweise, 52 Operatorbindungen, 918 Aufrufstellen; alle verglichenen
Diagnosen, Bindungen und Aufruffakten bytegenau unveraendert einschliesslich
AnalysisResult-Roundtrip. Diagnosecodes, Transportversionen und
package.json bleiben unveraendert; HTTP-Quelltext bleibt getrennt.

### V0.5.8, Paket 05: Abschluss und durchgaengige Operatorregression

Keine weitere Aenderung produktiver Sprachregeln. Die beiden gemessenen
Operator-Suiten pruefen alle 60 Originalprogramme (36 OPERATOR11,
24 OPERATOR12) weiterhin anhand der unveraenderten Listings, einschliesslich
expliziter Bindungs- und Diagnoseerwartungen. Fuer alle 98 statischen
Operatorbindungen wird zusaetzlich die identische SourceValue-Zielidentitaet
im SemanticCallIndex, der Validierungsstatus und die Incoming-/Outgoing-
Zuordnung geprueft, vor und nach AnalysisResult-Transport. O19/O21/O33/O34
und P12/P14 sind sechs bewusst abgelehnte, aber gebundene Operatorversuche;
O24 ist dagegen ein erfolgreicher Operatorversuch mit fehlerhaftem
nachfolgendem PROC-Transfer. Diese Bindungs-/Status-Erwartungen stammen
vom semantischen Modell, nicht aus gemessenen Compiler-Bindungsidentitaeten.
Der Navigationstest prueft nun auch Document Highlights fuer erfolgreiche
und abgelehnte Anwendungen derselben Ueberladung. Alle Vorkommen des
Operators werden als Text markiert, analog zur Referenzsuche.

HTTP-Hauptmodul: 0 Fehler, 195 Warnungen, 150 Hinweise; 179 interne
semantische Diagnosen, 22 Operatorueberladungen, 52 Operatorbindungen,
918 Aufrufstellen. Der Vergleich mit V0.5.6 einschliesslich Runde 12
(vor Paket 01) und mit Paket 04 ist fuer die projizierten Diagnosen,
Bindungen und Aufruffakten bytegenau identisch. Fuer jede der 52 gebundenen
Operatoranwendungen wurden mit physischen Dokumentpositionen und den
passenden Include-Kontexten Hover, Definition, Referenzen, Document
Highlights sowie Call-Hierarchy-Einstieg, Incoming und Outgoing vor/nach
AnalysisResult-Transport geprueft. Ergebnis: identische Ausgaben (bis
auf die absichtlich analysegebundene Generation der Hierarchieeintraege).
Hierbei wurden reale Provider mit einem minimalen Dokumentadapter
verwendet, keine echte VS-Code-Session. Der HTTP-Quelltext sowie das
externe Pruefskript bleiben ausserhalb des Repositories.

Keine offenen Fehlerzeilenabweichungen der 173 bisherigen Originalproben
(bei abgebrochenem Original: Primaerfehler); keine Verallgemeinerung zu
vollstaendiger Sprach- oder Laufzeitkompatibilitaet. Weiterhin vorlaeufig:
Typfamilien ausserhalb der Messungen (u.a. REF-Formale, virtuelle Arrays,
DATION), IDENT-Transfers verschiedener Praezisionen innerhalb einer
skalaren Klasse, weitere monadische Symbole und Prioritaet zwischen
verschachtelten Scopes. Die allgemeine PROC-Kompatibilitaet bleibt
getrennt. README und Messbestands-README dokumentieren den Abschluss;
historische Quellen, Listings und Messberichte bleiben unveraendert.
Vergleichender TypeScript-Check: 1118 Meldungszeilen exakt unveraendert;
regulaerer Build mit npm-Abhaengigkeiten lokal zu bestaetigen.
Keine Aenderung von Diagnosecodes, package.json oder Transportversionen
(AST 4, SemanticGraph 9, AnalysisResult 10). Die praktische Erprobung
im Editor bleibt lokal zu bestaetigen. V0.5.7 (Diagnoseunterdrueckung)
bleibt wie vereinbart als nachfolgendes Vorhaben offen.

Abschliessender repositoryweiter Testlauf (223 Testdateien): 1909 von
1939 Testfaellen bzw. Testsuiten bestanden, 30 wegen fehlender
VS-Code-LSP-Abhaengigkeiten nicht erfolgreich ausfuehrbar. Zusaetzliche
gezielte Pruefung der drei geaenderten Testsuiten: 74/74 bestanden.
Der Testlauf verwendet den vorhandenen TypeScript-Transpilationshook,
nicht die regulaer installierte npm-Umgebung; echte Worker-/Registry-
Integration bleibt lokal zu bestaetigen.

V0.5.8 (lokale Versionsfolge) - Paket 01: Diagnoseunterdrueckung
================================================================

Das urspruenglich als V0.5.7 geplante Vorhaben folgt nun auf die
abgeschlossene Operatorueberarbeitung (in den bisherigen Paketen V0.5.8
benannt). Die historischen Paketbezeichnungen und Messberichte bleiben
unveraendert. Ab hier bezeichnet V0.5.8 die Diagnoseunterdrueckung.
Arbeitsgrundlage ist der rekonstruierte Schlussstand der Operatorpakete.

Bestandsaufnahme
----------------

- SemanticDiagnosticCode enthaelt 141 stabile, fachlich benannte Codes.
  Validator.addSemanticDiagnostics uebernimmt nur UnusedSymbol und die
  beiden CASE-Codes in Problem; weitere Related Locations werden dort
  ebenfalls nicht uebernommen. Die vollstaendige Codeweitergabe ist
  Voraussetzung, aber keine Aenderung der semantischen Pruefregeln.
- Problem/ProblemCollection kennen bereits einen optionalen String-Code;
  Problem.withIncludeOccurrenceId erhaelt ihn. AnalysisResultTransport
  kodiert und dekodiert ihn bereits. DiagnosticMapper gibt ihn unveraendert
  an LSP-Diagnostic weiter. Kein neues Transportfeld fuer Diagnosecodes
  noetig. Die bestehenden Tags und Related Locations bleiben erhalten.
- Der Makro-Unused-Code preproc.unused-macro ist bereits vorhanden. Fuer
  viele Lexer-, Praeprozessor- und Parserprobleme sowie Inaktivitaetshinweise
  fehlen stabile Codes. Die Codevergabe erfolgt an der Erzeugungsstelle
  bzw. in den gemeinsamen Parser-Helfern, nicht anhand des fertigen Textes.
- DiagnosticPublicationManager speichert die Diagnosen jeder Unit und
  bildet daraus ausgewaehlte Kontexte bzw. eine projektweite Uebersicht.
  Compilerfehler aus allen Units bleiben sichtbar. Die Gruppierung nutzt
  das vollstaendige Diagnostic-Objekt; neu weitergegebene Codes koennen
  bisher gleichlautende, fachlich verschiedene Meldungen unterscheiden.
- CrossUnitUnusedFacts werden aus vollstaendigen Symbol-/Makroverwendungen
  berechnet, nicht aus der Anzahl publizierter Warnungen. Diese Fakten
  muessen auch bei ausgeblendeten Diagnosen vollstaendig erhalten bleiben.
- SettingsManager besitzt ressourcenbezogene Einstellungen fuer die
  Wurzel einer Analyse. Konfigurationsaenderungen invalidieren momentan
  alle Analysen und planen sie neu ein. Das ist ein vorhandener sicherer
  Aktualisierungspfad, keine Notwendigkeit fuer einen neuen Compilerlauf
  allein aufgrund eines Unterdrueckungsfilters. Das bestehende
  warnOnCharTruncation ist ein semantischer Schalter und bleibt aus
  Kompatibilitaetsgruenden zunaechst unveraendert (historischer Stand;
  durch Paket 05b aufgehoben).
- Physische Lexer-Token werden bereits fuer Folding genutzt. Fuer
  Unterdrueckungskommentare ist eine physische, versionsgebundene
  Auswertung moeglich, ohne PEARL-Grammatik, Praeprozessorbedingungen
  oder den AST zu veraendern.

Verbindliche Architekturgrenze
------------------------------

Unterdrueckung ist eine Entscheidung ueber die Veroeffentlichung, keine
Aenderung des Compilerergebnisses. Validator, SemanticContext,
ProblemCollection, SymbolUsageIndex, MacroOccurrenceIndex, Call Hierarchy
und weitere LSP-Funktionen behalten ihre vollstaendigen Informationen.
Keine als verwendet markierten Symbole, keine deaktivierten Pruefregeln
und kein Vergleich von Meldungstext, Symbolschreibweise oder blossen Tags.
Originalcompilerproben laufen weiterhin ohne Publikationsfilter.

Ein eigenstaendiger, rein darstellender Unterdrueckungspolicy-Baustein
entscheidet ueber exakte stabile Codes, Schweregrad, physischen
Primaerort und Ausfuehrungskontext. DiagnosticPublicationManager wendet
ihn bei den einzelnen Unit-Beitraegen sowohl im ausgewaehlten Kontext als auch in der Uebersicht
an, vor Gruppierung und Herkunftszusaetzen. Nicht die Related Locations
oder die Include-Aufrufposition bestimmen den Geltungsbereich. Rohe
Unit-Diagnosen und CrossUnitUnusedFacts bleiben erhalten; ein gefilterter
Warnungsbeitrag zaehlt nicht als von dieser Warnung betroffener Kontext.
Eine eventuell verbleibende optische Markierung ist davon getrennt zu
behandeln. Unbekannte Codes und ungueltige Regeln duerfen keine anderen
Diagnosen ausblenden.

Abgestimmte Bedienung (Details vor Implementierung festlegen)
------------------------------------------------------------

Primaerer Anwendungsfall: API-Header mit absichtlich vollstaendigem
Deklarationsumfang. Nur Unused-Warnungen der Symbole und optional der
Makros aus diesem physischen Header ausblenden, nicht aus dem einbindenden
Programm oder dessen weiteren Includes. Projekt-/Dateiregeln gelten
fuer alle Ausfuehrungen dieses Headers im jeweiligen Konfigurationsbereich. Quelltextregeln sind dagegen
ausfuehrungskontextabhaengig (siehe unten).

Vorgesehene VS-Code-Einstellung (historischer Entwurf; seit Paket 05b
pearl.diagnostics.disable): pearl.diagnostics.suppress als Liste
von Regeln mit codes (exakte Codes) und optional files (Dateimuster,
bezogen auf die physische Datei im zustaendigen Workspace-Ordner).
Ohne files gilt die Regel projektweit im betreffenden Konfigurations-
bereich. Beispiel: {"files":["Include/API/**"],"codes":["semantic.unused-symbol",
"preproc.unused-macro"]}. Damit sind auch fremde, nicht zu aendernde
Header konfigurierbar. Multi-Root, externe Dateien, Pfadnormalisierung,
Konfigurationsfehler und Settings-Aktualisierung sind vor Implementierung
explizit zu testen. Keine stillschweigende Ausdehnung eines relativen
Dateimusters auf Dateien ausserhalb des Workspace. Der genaue Name und
die Mustersyntax sind Entwurfsentscheidungen, noch keine vorhandene API.

Vorgesehene optionale Quelltextsteuerung ueber normale PEARL-Kommentare:

    ! pearl-lsp: disable semantic.unused-symbol
    DCL ErrorNone INV FIXED INIT(0);
    DCL ErrorTimeout INV FIXED INIT(1);
    ! pearl-lsp: enable semantic.unused-symbol

Ein disable am Dateianfang ohne enable erfasst den Rest dieser physischen
Datei. Ein disable-next-line kann eine einzelne Diagnosezeile
abdecken, ist aber keine AST-basierte Deklarationsunterdrueckung.
Nur echte, physische Kommentar-Token erkennen; keine Direktiven in
Zeichenliteralen, Makroersetzungen, schaltbaren Kommentaren oder
Compileroptionen. Die physische Erkennung wird von der Wirksamkeit im
Ausfuehrungskontext getrennt. Nur in der jeweiligen Ausfuehrung aktive
Kommentare wirken als disable, enable, disable-next oder disable-next-line; inaktive
Kommentare des externen oder internen Praeprozessors bleiben wirkungslos.
Bei mehrfacher Einbindung derselben Datei kann die Wirksamkeit folglich
je Ausfuehrung verschieden sein. Kein Zustand wird zwischen physischen
Dateien oder getrennten Include-Ausfuehrungen vererbt. Die Publikation
verwendet die zur Analyse gehoerenden, versionsgebundenen Kontextdaten,
nicht den aktuell im Editor gewaehlten Kontext als Ersatz fuer Provenienz.
Details zur Zeilengrenze, Verschachtelung, Mehrfachcodes, Fehlerfeedback
und zur Behandlung nicht eindeutig zuordenbarer Diagnosen vor der
Implementierung festlegen. Quelltextregeln koennen Projektregeln
nicht implizit aufheben. Unterdrueckung gilt nicht fuer weitere Includes.

Verbindlicher Umfang: nur explizit ausgewaehlte Warnungen sind
unterdrueckbar. Error, Information und Hint sind nicht unterdrueckbar.
Insbesondere bleiben Inaktivitaetsmarkierungen nach den bisherigen
Kontextregeln erhalten. Kein pauschales Ausschalten aller Diagnosen und
kein implizites Wildcard-Matching fuer Codes. Unbekannte Codes und
fehlerhafte Direktiven werden diagnostiziert; die Entscheidung ueber
zulaessige Schweregrade liegt zentral in der Policy.
Eine AST-basierte Einzeldeklarationsregel war nicht Voraussetzung fuer den
API-Header-Anwendungsfall; die in Paket 05b abgestimmte Erweiterung
disable-next wird in Paket 06 umgesetzt.

Warnungsunterdrueckung und optische Darstellung
-----------------------------------------------

Ein absichtlich nicht verwendeter API-Bestandteil bleibt semantisch
ungenutzt und soll weiterhin als solcher optisch erkennbar sein. Die
Unterdrueckung einer Unused-Warnung beseitigt die Warnung, nicht die
bisherige Abdunkelung. Gleiches gilt fuer die aus einer unterdrueckten
Warnung stammende Unnecessary-Markierung, soweit sie nach den bisherigen
Kontextregeln sichtbar waere. Die projektweite Used-Konsolidierung
bleibt unabhaengig und geht der Erzeugung einer Ersatzmarkierung voraus;
projektweit als verwendet erkannte Symbole erhalten keine neue Markierung.
Die bestehende Uebersicht ohne gewaehlten Kontext bleibt ohne potentiell
irrefuehrende Unnecessary-Abdunkelung.

Vorgesehener technischer Ansatz (in Paket 04 praktisch zu pruefen): eine
rein publizierte Ersatzdiagnose mit Hint und Unnecessary anstelle der
unterdrueckten Warnung, mit demselben Code und Primaerort. Sie ist keine
neue Compilerdiagnose und darf nicht als Warnung oder als Inaktivitaets-
markierung in die Kontextzusammenfuehrung eingehen. Der bisherige Test
auf Hint + Unnecessary allein identifiziert Inaktivitaet nicht mehr
eindeutig; Paket 03 liefert dafuer stabile Codes, Paket 04 trennt die
beiden Kategorien. Verhalten in Problems-Ansicht und Hover sowie
Abdunkelung muessen im echten VS-Code-Client geprueft werden. Falls der
Ansatz dort nicht genuegt, bleibt das Darstellungsziel verbindlich und
die technische Umsetzung ist entsprechend anzupassen.

Paketplanung
------------

01. Bestandsaufnahme und Architekturgrenze (dieses reine Dokumentationspaket).
02. Vollstaendige Weitergabe bestehender semantischer Diagnosecodes;
    Paritaet bis LSP, Absicherung der bisherigen CrossUnit-Logik und
    Dokumentation der abgestimmten Entscheidungen.
03. Stabile Codes fuer bisher unbenannte lexikalische, syntaktische,
    Praeprozessor- und sonstige Diagnosen; Codekatalog und Tests.
04. Unterdrueckungspolicy und Integration in DiagnosticPublicationManager,
    einschliesslich Erhaltung der optischen Kennzeichnung, Kontextwechsel,
    Herkunftszaehlung und Entfernen von Units.
05. Projekt-/Dateikonfiguration mit validierten Regeln, Workspace-Grenzen
    und Aktualisierung ohne Verlust der vollstaendigen Diagnosedaten.
05a. Komfortschalter fuer Unused-Symbole.
05b. Konsolidierung der drei Diagnoseeinstellungen und Entfernung des
     alten CHAR-Truncation-Compilerschalters.
06. Kontextabhaengige Quelltextsteuerung; echte physische Kommentar-Token,
    Geltungsbereiche, disable-next fuer syntaktische Sprachkonstruktionen
    und Praeprozessordirektiven, versionsgebundene Aktualisierung.
07. Gesamtpruefung, Dokumentation der Codes und Bedienung, HTTP-Server
    und praktische Abnahme. Keine Unterdrueckung als Compileroption.

Regression: Ohne Regeln unveraenderte Texte, Schweregrade, Positionen,
Tags, Related Locations und semantische Fakten; neue Codes als ausdruecklich
beabsichtigte Erweiterung (eventuelle Gruppierungsunterschiede gesondert
pruefen). HTTP-Hauptmodul: 0 Fehler, 195 Warnungen, 150 Hinweise vor
Publikationsfilter; das ist nicht der projektweit konsolidierte Bestand.
173 Originalcompilerproben weiterhin entsprechend dem Abschluss der
Operatorueberarbeitung. Testen: unbenutzte API-Symbole vs. normale lokale
Symbole, mehrfach inkludierte Header, projektweite Used-Fakten, unbekannte
Codes, aktive/inaktive Direktiven in unterschiedlichen Include-Ausfuehrungen,
Erhaltung der Abdunkelung ohne Warnung, Konfigurationswechsel, Entfernen von Regeln und Unit-Wechsel,
Transport-Paritaet und vollstaendige Navigation trotz Unterdrueckung.

Paket 01: ausschliesslich ARCHITECTURE.md ergaenzt. Keine produktive
Aenderung, keine Transportversions- oder package.json-Aenderung, kein
neuer Testlauf. Die damals offenen Bedienungsentwuerfe wurden mit den
in Paket 02 dokumentierten Entscheidungen abgestimmt.


V0.5.8 - Paket 02: Vollstaendige semantische Diagnosecodeweitergabe
-----------------------------------------------------------------

Validator.addSemanticDiagnostics uebernimmt nun diagnostic.code fuer
jede semantische Diagnose unveraendert in ProblemOptions. Alle 141
bestehenden Codes sind damit auf diesem Pfad weitergabefaehig. Es gibt
keine textbasierte Zuordnung, keine neuen Codes und keine Aenderung der
semantischen Pruefregeln. Schweregrade, Tags, Primaerpositionen,
Include-Provenienz und die bisherige CASE-spezifische Weitergabe von
Related Locations bleiben unveraendert. Andere semantische Related
Locations verbleiben wie zuvor im SemanticContext; deren generelle
Publikation ist nicht Bestandteil dieses Pakets.

ProblemCollection, AnalysisResultTransport und DiagnosticMapper besitzen
bereits die erforderlichen Felder. Keine Aenderung des Wire-Formats,
keine Transportversionsaenderung, keine Anpassung von package.json.
DiagnosticPublicationManager konsolidiert unveraendert nur UnusedSymbol
und preproc.unused-macro bei nachgewiesener projektweiter Verwendung.
Gleichlautende Diagnosen mit verschiedenen Codes bleiben in der Uebersicht
getrennt, gleiche Codes mit sonst identischer Darstellung werden wie
bisher gruppiert. Noch keine Benutzer-Unterdrueckung, keine Ersatz-Hints.

Regressionen: Diagnosepraesentation prueft explizite Codes und die
Paritaet aller in den Testprogrammen auftretenden semantischen Diagnosen
vor und nach dem Transport. Originalcompilerproben pruefen zusaetzlich
den Code publizierbarer semantischer Warnungen auf Problem-Ebene.
Include-Kontext-Tests pruefen Fehler- und Warnungscodes nach Transport,
Mapping und Publikation; ein Gruppierungstest unterscheidet fachliche
Codes bei identischer Meldung und Position.

Pruefung im bereitgestellten Arbeitsstand: 187/187 Tests der
Diagnosepraesentation und RTOS-UH-Compiler-/Operatorproben bestanden
(mit globalem ts-node im Transpile-only-Modus). 50/50 Tests der vier
LSP-Diagnosesuiten bestanden mit temporaeren Test-Doubles fuer die
fehlenden LSP-Konstanten und TextDocument; diese Hilfen werden nicht
mitgeliefert. npm ci scheiterte an EAI_AGAIN beim Registry-Zugriff.
Regulaerer Typecheck, Build, vollstaendiger Testlauf und echter
VS-Code-/Worker-Betrieb sind nicht verifiziert. HTTP-Server nicht
bearbeitet und in diesem Paket nicht erneut analysiert.


V0.5.8 - Paket 03: Stabile nichtsemantische Diagnosecodes
--------------------------------------------------------

LexerDiagnosticCode (9), ParserDiagnosticCode (150) und
PreprocDiagnosticCode (32) sind nach dem Vorbild von
SemanticDiagnosticCode eigene String-Enums in den verantwortlichen
Phasen. Zusammen mit den unveraenderten 141 semantischen Codes stehen
332 stabile Identitaeten zur Verfuegung, davon 190 neu in Paket 03.
Der bestehende Wert preproc.unused-macro bleibt erhalten; die bisherige
Exportkonstante verweist auf PreprocDiagnosticCode.UnusedMacro.
DIAGNOSTIC_CODES.md dokumentiert alle Codes, die Schweregrade der
nichtsemantischen Codes und die jeweiligen autoritativen Enum-Dateien.

Die Codes werden an den fachlichen Erzeugungsstellen gesetzt. Es gibt
keine Klassifikation anhand von Meldungstext, Datei-/Zeilennummern oder
nachtraeglicher Inspektion der fertigen ProblemCollection. Wiederholte
fachlich gleiche Pruefungen teilen sich einen Code. Die allgemeinen
ParserBase-Erwartungen klassifizieren die erwartete Tokenart; bei einem
einzelnen Trennzeichen unterscheidet expectOperator dieses anhand der
Grammatikanforderung (z.B. expected-semicolon). Frei formulierte
Meldungen koennen den Code nicht aendern. Direktiven-Syntax im Parser
und Ausfuehrungsdiagnosen des Praeprozessors behalten ihre jeweilige
Phasenidentitaet. Fachlich spezifische Grammatikfehler haben eigene Codes.

Auch die Makroexpansion (Callback transportiert den Code zusaetzlich zum
bisherigen Ort und Text), die Compiler-INCLUDE-Ausfuehrung und die
internen Compilerbedingungen reichen ihre Codes explizit weiter. Die
Include-Provenienz bleibt erhalten. Der Validator kennzeichnet die
beiden vorhandenen Inaktivitaets-Hints mit preproc.inactive-code bzw.
preproc.inactive-compiler-code, unter Beibehaltung von Hint und
Unnecessary. Die spaetere Publikationspolicy kann sie somit von reinen
Darstellungsdiagnosen unterscheiden. Der DiagnosticPublicationManager
selbst bleibt in diesem Paket unveraendert. Keine Aenderung von
Analyseergebnissen, Meldungstexten, Schweregraden, Tags, Quelltextorten,
Recovery, Transportformaten oder package.json; keine Unterdrueckung.
ProblemOptions.code bleibt optional fuer Infrastruktur und Testobjekte;
die vorhandenen produktiven Diagnose-Erzeugungsstellen setzen es.

Regressionen: Diagnosepraesentation prueft alle im Testkorpus
auftretenden Codes gegen die vier Enums, Eindeutigkeit der Codes,
Warnungs- und Hint-Identitaeten, Meldungen, Schweregrade, Positionen,
Tags sowie Transport-Roundtrip. Makroexpansion prueft Zyklus- und
Tiefenfehler getrennt. LSP-Tests pruefen die Codes der Inaktivitaets-
markierungen nach Mapping und Kontextauswahl.

Pruefung im bereitgestellten Arbeitsstand: 780/780 Tests der ausgefuehrten
Lexer-, Parser-, Preproc-, Validator- und LSP-Suiten bestanden (globales
TypeScript/ts-node transpile-only; fuer fehlende LSP-Konstanten und
TextDocument die temporaeren Test-Doubles aus Paket 02). Eine zusaetzliche
LSP-Suite (analysisResultProviderParity.test.ts) konnte wegen des fehlenden
Moduls vscode-languageserver nicht geladen werden. Der regulaere
Typecheck und Build bleiben wegen fehlender Projektabhaengigkeiten
unverifiziert; der versuchte globale Typecheck meldet Fehler, insbesondere
fehlende LSP-/VS-Code-Typen und Folgefehler. Keine Test-Doubles im Paket.
HTTP-Server weder veraendert noch erneut analysiert.


V0.5.8 - Paket 04: Unterdrueckungspolicy und Publikationsintegration
-----------------------------------------------------------------

DiagnosticSuppressionPolicy ist ein eigenstaendiger LSP-Baustein. Seine
normalisierten DiagnosticSuppressionRules enthalten genau einen stabilen
Code und eine exakte physische Source-URI; optional eine Unit-URI,
eine Include-Occurrence-ID und einen halb-offenen LSP-Quelltextbereich.
Entscheidend ist der Start der Primaerdiagnose, nicht ein Related Location,
ein Include-Aufruf oder eine Ueberlappung am Ende der Diagnose. Ein
fehlender Occurrence-Filter gilt fuer alle passenden Ausfuehrungen;
null bezeichnet explizit die Root-Ausfuehrung (nur bei gleicher Source-
und Unit-URI). Ein nicht eindeutig einer Include-Ausfuehrung zugeordneter
Diagnosebeitrag erfuellt keine Regel fuer eine konkrete Occurrence-ID.
Es gibt kein implizites Wildcard-Matching. Die spaeteren Adapter muessen
Dateimuster bzw. Quelltextdirektiven in diesen physischen Geltungsbereich
aufloesen; sie sind noch nicht Bestandteil dieses Pakets.

Die Policy indiziert gueltige Regeln nach Source-URI und kopiert deren
Bereiche. Sie kennt die stabilen Codes aus den vier autoritativen Enums
und stellt isKnownDiagnosticCode fuer die Adapter bereit. Unbekannte
Codes und ungueltige normalisierte Regeln werden einzeln verworfen und
mit Index und Grund in rejectedRules gemeldet. Die Rueckmeldung an den
Anwender erfolgt erst in den Settings-/Quelltextadaptern (Pakete 05/06).
Der Schweregrad der tatsaechlichen Diagnose wird bei jeder Entscheidung
geprueft: ausschliesslich Warning ist unterdrueckbar. Ein passender Code
allein reicht nicht aus; Error, Information, Hint und Diagnosen ohne
bekannten String-Code werden durch keine Regel unterdrueckt.

DiagnosticPublicationManager.setSuppressionPolicy ersetzt die globale
Policy fuer Projekt-/Dateiregeln und publiziert die gespeicherten Unit-
Ergebnisse erneut, ohne Analyse, ohne Wechsel der Kontextauswahl und
unter Beachtung von lastSent. Der optionale sechste publish-Parameter
sourceSuppressionPolicy wird zusammen mit der jeweiligen Unit gespeichert
und bei deren Ersetzung oder Entfernung ebenfalls ersetzt bzw. entfernt.
Das ist der Anschluss fuer spaetere versionsgebundene Quelltextregeln;
die Erkennung und Auswertung aktiver Kommentare bleibt Paket 06.
Projekt- und Quelltextregeln wirken additiv, ohne gegenseitiges Aufheben.
Standardmaessig ist die globale Policy leer und keine Unit-Policy gesetzt;
der bestehende Aufruf in server.ts bleibt unveraendert. Paket 04 bietet
also noch keine Anwenderkonfiguration. Paket 05 muss die Projektpolicy
auch bei Aenderung der bekannten physischen Quellen aktualisieren.

Die bisherigen Project-Used-Nachweise und die Auswahl der tatsaechlichen
Include-Ausfuehrung werden vor der Darstellung beruecksichtigt.
Unterdrueckte Beitraege werden vor Gruppierung/Herkunftszaehlung aus der
Uebersicht entfernt. Dort entsteht keine neue Abdunkelung. In einer
bisher abdunkelnden Darstellung (gewaehlter bzw. eindeutiger Kontext)
wird eine unterdrueckte Warning mit Unnecessary als reine LSP-Ersatz-
Diagnose mit Hint veroeffentlicht. Code, Text, Range und Tags bleiben
identisch; eine Warning ohne Unnecessary entfaellt vollstaendig.
Die Ersatzdiagnose wird nie als Unit-Beitrag gespeichert und nimmt
nicht an der kontextuebergreifenden Gruppierung teil. Inaktivitaets-Hints
werden in der Uebersicht anhand der beiden PreprocDiagnosticCode-Werte
identifiziert, nicht allein anhand von Hint + Unnecessary. Die
bestehende Sichtbarkeit echter Fehler aus allen Units bleibt unveraendert.
Andere (zukuenftige) Hints werden nicht als Inaktivitaet fehlklassifiziert.

Keine Aenderung der Analyse, Symbol-/Makroverwendungen, Compilerpruefungen,
Transportformate, Transportversionen oder package.json. Die lokale
Typverengung beim Zugriff auf previousSelection wurde in der bereits
geaenderten Publikationsklasse explizit formuliert, um die bisherige
Union mit dem leeren String zu vermeiden.

Regressionen: 12 neue Tests fuer exakte Codes/Schweregrade, Primaerort,
halb-offene Bereiche, ungueltige Regeln, Policy-Snapshots, Occurrence-
Geltung, Wiederpublikation, additive Policies, Inaktivitaet, Kontext-
Herkunft und Unit-Wechsel. Ein echter Validator-/Transport-Test prueft
zusaetzlich die unveraenderten Analyseergebnisse und Document Highlights
bei Unterdrueckung und Wiederherstellung. Bestehende Inaktivitaets-
Testobjekte verwenden nun den in Paket 03 eingefuehrten Code.
Pruefung: 792/792 ausgefuehrte Tests in Lexer-, Parser-, Preproc-,
Validator- und LSP-Suiten (globales ts-node, transpile-only; temporaere
LSP-Test-Doubles wie in Paket 02/03). Der erste breitere Testlauf mit
separaten Prozessen wurde wegen Zeitlimits abgebrochen; die genannten
792 stammen aus dem vollstaendig beendeten gemeinsamen Testprozess.
analysisResultProviderParity.test.ts und weitere nicht ausgefuehrte
Suiten sind darin nicht enthalten. npm run typecheck bleibt wegen
fehlender Projektabhaengigkeiten (LSP-/VS-Code-/Node-Typen und Folgefehler)
unverifiziert; kein regulaerer Build oder echter VS-Code-Client-Test.
Die Darstellung von Hint + Unnecessary (Problems, Hover, Abdunkelung)
ist lokal praktisch zu bestaetigen; das LSP-Ergebnis allein beweist
nicht das Verhalten des Editors. Keine Test-Doubles im Paket.
HTTP-Server weder veraendert noch erneut analysiert.


V0.5.8 - Paket 05: Projekt- und dateibezogene Diagnoseunterdrueckung
-----------------------------------------------------------------

Die ressourcenbezogene VS-Code-Einstellung pearl.diagnostics.suppress
ist jetzt in package.json als Array von Objekten mit verpflichtendem,
nicht leerem codes-Array und optionalem, nicht leerem files-Array
registriert; Default ist []. Es gibt keine neuen Paketabhaengigkeiten
und keine Versionsaenderung. README.md beschreibt die Bedienung.
Beispiel:

    {"pearl.diagnostics.suppress": [
        {"files": ["Include/API/**"],
         "codes": ["semantic.unused-symbol", "preproc.unused-macro"]}
    ]}

SettingsManager fragt diese Einstellung getrennt von den
Compiler-/Worker-Einstellungen und pro physischem Workspace-Ordner ab.
Die effektive Konfiguration des tiefsten enthaltenden Workspace-Ordners
ist massgeblich, nicht der Workspace der einbindenden Unit. Regeln ohne
files gelten im ganzen betreffenden Ordner. Ausserhalb aller Workspace-
Ordner greift in einem Folder-Workspace keine Projektregel, auch keine
Regel ohne files. Im Open-File-Modus ohne Workspace wird die ungebundene
Konfiguration abgefragt; nur Regeln ohne files koennen dort wirken.
Diese konservative Behandlung externer Dateien ist eine konkrete
Entscheidung dieses Pakets. Es wird keine implizite Wurzel aus dem Pfad
der geoeffneten oder einbindenden Datei abgeleitet.

ProjectDiagnosticSuppressionSettings validiert unbekannte Eingaben und
loest die Muster nur fuer bekannte physische Source-URIs in exakte
DiagnosticSuppressionRules auf. Die Pfade werden mit den bestehenden
URI-Hilfen dekodiert und mit path.relative relativ zum Workspace
bestimmt. Das Matching ist lexikalisch (kein realpath und kein
Dateisystemscan) und nutzt / als plattformunabhaengiges Trennzeichen.
Muster sind gross-/kleinschreibungssensitiv; * und ? gelten innerhalb
von Segmenten, ** als vollstaendiges Segment fuer null oder mehr
Segmente. Absolute Pfade, leere Segmente, . und .., Backslashes,
Zeichenklassen und Brace-Expansion sind ausgeschlossen. Wildcards in
Diagnosecodes werden nicht interpretiert. Ein ungueltiges files-Array
verwirft die ganze Regel, niemals die Dateibeschraenkung allein.
Unbekannte Codes werden einzeln verworfen; gueltige Geschwistercodes
bleiben verwendbar. Unerwartete Eigenschaften oder strukturell
ungueltige Regeln werden verworfen. Konfigurationsfehler werden mit
Ordner und Regelnummer im LSP-Ausgabekanal gemeldet, nicht als PEARL-
Compilerdiagnosen. Ob ein bekannter Code im konkreten Fall eine
unterdrueckbare Warning bezeichnet, entscheidet unveraendert die
DiagnosticSuppressionPolicy anhand des tatsaechlichen Schweregrades.
Mehrfach passende Projektregeln wirken additiv, Duplikate werden
zusammengefasst. Keine Vererbung ueber Include-Grenzen.

ProjectDiagnosticSuppressionController verwaltet die geladenen
Settings-Snapshots. Generationen verhindern, dass alte asynchrone
Antworten neuere Settings ersetzen; fehlgeschlagene Abfragen lassen
Diagnosen fuer den betroffenen Ordner sichtbar. Bei Aenderung der
Workspace-Zugehoerigkeit werden alte Regeln sofort verworfen, bevor
die neuen Ordnersettings geladen sind. Vor der ersten Publikation
einer neuen Unit wird deren gesamter physischer Quellenbestand in die
Policy einbezogen (auch Sources ohne Diagnosen). Nach Unit-Ersetzung
und Unit-Entfernung wird der Bestand bereinigt. Solange die asynchrone
Konfiguration noch nicht vorliegt, kann die urspruengliche Warnung
sichtbar sein; eine erneute Publikation korrigiert die Darstellung.
Unveraenderte Source-Mengen bzw. normalisierte Regel-Snapshots werden
nicht erneut angewendet. DiagnosticSuppressionPolicy.changedSourcesFrom
und DiagnosticPublicationManager.getKnownSourceUris erlauben die
Wiederpublikation nur der von geaenderten Regeln betroffenen bekannten
physischen Dateien. lastSent bleibt als weitere Publikationssicherung.

Der VS-Code-Client nutzt weiterhin die bestehende Middleware und
AnalysisWorkerConfigurationCoordinator fuer die Reihenfolge der
Konfigurationsbenachrichtigungen. SettingsManager registriert die
bisherigen sieben Einstellungen getrennt von
pearl.diagnostics.suppress. Nur die separate Registrierung der
Unterdrueckung wird von der Middleware in die interne Notification
pearl/diagnosticSuppressionConfigurationChanged umgesetzt. Ihr Handler
laedt die Projektpolicy neu, ohne Validator-Invalidierung, Analyse-
Scheduling, Folder-Discovery oder erzwungenen Worker-Neustart. Bei
Aenderung anderer Einstellungen bleibt der bisherige Pfad erhalten;
bei allgemeinen LSP-Notifications ohne eindeutige Kategorie wird
konservativ auch wie bisher neu analysiert. Bei mehreren gleichzeitig
geaenderten Kategorien gilt dies ebenfalls. Die gemeinsame Konstante
und Erkennung befinden sich in diagnosticSuppressionConfigurationProtocol.
Der Compiler-Settings-Snapshot wird explizit ohne diagnostics an den
Executor uebergeben; keine Erweiterung von PearlSettings oder Transport.
Der Quelltextkommentar-Adapter bleibt Paket 06.

Regressionen: 13 neue Tests pruefen Mustersyntax, exakte Dateigrenzen,
Multi-Root und externe Quellen, Open-File-Modus, Fehlerbehandlung,
Duplikate, spaet entdeckte Quellen, Wiederpublikation, Scope-Aenderungen,
veraltete Antworten, Shutdown, getrennte Abfragen und Registrierung.
829/829 ausgefuehrte Tests bestanden: der gemeinsame Testlauf aus
Paket 04 sowie die neuen Settings-Tests, bestehende Settings-Tests
und Client-Tests des AnalysisWorkerConfigurationCoordinator. Globales
ts-node im Transpile-only-Modus; temporaere LSP-Test-Doubles wie in
Paket 04, ergaenzt um die Konfigurationsnotification-Konstante. Der
regulaere Typecheck bleibt wegen fehlender VS-Code-/LSP-Typen und
weiterer Ausgangsfehler unverifiziert. Kein regulaerer Build oder
realer VS-Code-Test; insbesondere dynamische Registrierung, tatsaechliche
Konfigurationszustellung und die optische Hint-Darstellung muessen lokal
bestaetigt werden. Keine Test-Doubles im Paket. HTTP-Server nicht
bearbeitet; nur die Archiv-Dateiliste fuer ein Anwendungsbeispiel
eingesehen.


V0.5.8 - Paket 05a: Globaler Unused-Warnungsschalter
--------------------------------------------------

pearl.warnOnCharTruncation (Default true) bleibt aus Kompatibilitaets-
gruenden unveraendert ein semantischer Schalter. Neu ist die ressourcen-
bezogene boolesche Einstellung pearl.warnUnusedSymbol (Default true).
Nur ein explizites false erzeugt eine zusaetzliche Projektregel ohne
Dateimuster fuer semantic.unused-symbol. Die Einstellung verwendet die
physische Workspace-Zuordnung, die additive Regelkomposition und die
bisherigen Dimming-Regeln aus Paket 05. Externe Dateien ausserhalb des
Workspace bleiben ausgenommen; ohne Workspace gelten ungebundene
Settings. true hebt keine anderweitige Unterdrueckungsregel auf.
WrittenButNeverRead, ReadButNeverWritten und UnusedMacro bleiben separat
steuerbar. Keine Aenderung der Analyse oder der CrossUnitUnusedFacts.

SettingsManager fragt beide reinen Publikationseinstellungen getrennt
ab, registriert sie aber gemeinsam in einer von den Compiler-Settings
getrennten LSP-Konfigurationsregistrierung. Die bestehende interne
Notification gilt fuer jede nichtleere Teilmenge dieser beiden Keys.
Projektregeln und Unused-Schalter werden unabhaengig geladen; ein Fehler
einer Abfrage verwirft nicht die gueltigen Regeln der anderen. Ungueltige
Schalterwerte werden gemeldet und nicht als false interpretiert.
Der neue Schalter ist nicht Teil von PearlSettings und wird wie diagnostics
vor Uebergabe des Settings-Snapshots an den Executor entfernt.

Gezielte Tests: bestehende CHAR-Truncation-Tests, Settings-/Policy-Tests,
auch fuer erneute Publikation, Scope, unabhaengige Ladefehler und
unveraenderte sonstige Warnungen. Transpile-only mit temporaeren
LSP-Test-Doubles wie in Paket 05. Kein regulaerer Typecheck, Build oder
realer VS-Code-Test in dieser Umgebung. HTTP-Server nicht geaendert.


V0.5.8 - Paket 05b: Einheitliche Diagnosekonfiguration
-----------------------------------------------------

Dieser Abschnitt revidiert die historischen Entscheidungen aus Paket 01,
05 und 05a zur Beibehaltung des semantischen CHAR-Truncation-Schalters
und zu den bisherigen Einstellungsnamen. Verbindlich sind jetzt:

    pearl.diagnostics.disableCharTruncation (boolean, Default false)
    pearl.diagnostics.disableUnusedSymbol (boolean, Default false)
    pearl.diagnostics.disable (Array, Default [])

Vor dem ersten offiziellen Release bewusst keine Kompatibilitaetsaliasse,
Fallbacks oder automatische Migration. Nur explizites true eines
booleschen Schalters erzeugt eine zusaetzliche Projektregel ohne files:
semantic.possible-character-truncation bzw. semantic.unused-symbol.
Alle drei Einstellungen sind ressourcenbezogen; dieselben Scope-Grenzen,
Validierung, additive Regelkomposition und Publikationsregeln gelten.
false hebt keine andere Regel auf. Die Abfragen sind unabhaengig;
ungueltige Werte oder fehlgeschlagene Abfragen werden gemeldet und
verwerfen nicht die gueltigen Regeln der anderen Einstellungen.

Der Compiler liefert CHAR-Truncation-Diagnosen immer. PearlSettings,
defaultSettings, CompilerFirstPass, SemanticAnalysisOptions und
SemanticAnalysisState besitzen keinen Warnungsschalter mehr. Zuweisung,
Argument- und RETURN-Pruefungen bleiben unveraendert. SettingsManager
projiziert den gesamten pearl-Settings-Abschnitt explizit auf die in
PearlSettings deklarierten Analysefelder; auch alte oder unbekannte
Publikationseinstellungen gelangen nicht zum Executor. Keine neue
Transportstruktur und keine Aenderung der Analyseergebnisversion.

Alle drei Publikationseinstellungen werden zusammen getrennt von den
Analyse-Settings registriert; jede nichtleere Teilmenge dieser Keys
verwendet die bestehende interne Notification. Aenderungen erfordern
keine erneute Analyse oder einen Worker-Neustart. Der normale Fallback
fuer allgemeine LSP-Konfigurationsbenachrichtigungen bleibt erhalten.
Die physische Workspace-Zuordnung gilt nun auch fuer CHAR-Truncation:
anders als beim alten Unit-bezogenen Schalter bleiben externe Dateien
in einem Folder-Workspace von Projektregeln ausgenommen. Im Einzeldatei-
betrieb gelten weiterhin die ungebundenen Settings.

Praktischer Zwischenstand laut Anwender am HTTP-Server: der alte
warnUnusedSymbol-Schalter reduzierte die Zahl der Warnungen von 275 auf
112; die extern ueber eine Speicherkennung ausgewertete modulglobale
Variable Version blieb trotz unterdrueckter Warnung abgedunkelt. Die
gewuenschte Hint+Unnecessary-Darstellung ist damit im echten VS-Code-
Client fuer diesen Fall bestaetigt. Keine Aenderung am HTTP-Server.

Abgestimmter Direktivenumfang fuer Paket 06 (noch nicht implementiert):

    disable           code [, code ...]
    enable            code [, code ...]
    disable-next      code [, code ...]
    disable-next-line code [, code ...]

Jeder Code wirkt unabhaengig; unbekannte Codes werden diagnostiziert,
ohne die gueltigen Geschwistercodes aufzuheben. disable/enable wirken
bereichsbezogen pro Code. disable-next-line meint exakt die unmittelbar
folgende physische Zeile, auch wenn sie leer ist oder einen Kommentar
enthaelt. disable-next ist der bevorzugte strukturbezogene Fall: die
naechste vollstaendige syntaktische Konstruktion (z.B. DCL, SPC, TYPE,
PUT/GET samt mehrzeiliger Formatliste, BEGIN, IF, CASE, TASK, PROC) oder
eine einzelne Praeprozessordirektive (z.B. #IF, #INCLUDE, #DEFINE).
#IF erfasst nicht den gesamten bedingten Block, #INCLUDE erfasst nicht
die eingebundene Datei. Kein Semikolon-Textscan: AST und vorhandene
Praeprozessorstrukturen liefern die Grenzen. Die ausschliesslich physische
Dateigueltigkeit, Kontextaktivitaet, Include-Provenienz und Bindung an
das Analyseergebnis bleiben verbindlich. Zielknotenauswahl, Recovery,
ueber Include-Grenzen verteilte Konstruktionen und eindeutige Provenienz
sind in Paket 06 praezise festzulegen. Die Policy selbst bleibt gemeinsam.

Regressionen: 1834/1834 ausgefuehrte Tests bestanden (Lexer, Parser,
Praeprozessor, Validierung, LSP ohne AnalysisResultProviderParity,
Semantik, Settings, AnalysisResult- und Graph-Transport, Client-Worker-
Konfigurationskoordination, lokale Executor-/Snapshot-Tests). Vier
zusaetzliche Settings-Tests pruefen identische Scope-/Publikationsregeln,
additive Wirkung und Ladefehler, Ausschluss alter Settings aus den
Analyse-Snapshots sowie eine echte CHAR-Diagnose durch Analyse,
Transport, Unterdrueckung und Wiederpublikation ohne erneute Analyse.
Die bisherigen semantischen Tests pruefen jetzt bedingungslose
Diagnoseerzeugung. Testdaten fuer Worker und Transport wurden an
PearlSettings angepasst. Globales ts-node, Transpile-only und temporaere
LSP-Test-Doubles; keine echten Worker-Builds und kein regulaerer
VS-Code-Client-Test dieses Pakets. Der regulaere Typecheck bleibt wegen
fehlender Projektabhaengigkeiten und bestehender Ausgangsfehler offen.


### V0.5.8 Paket 06 – Quelltextbezogene Diagnoseunterdrueckung

Die in Paket 05b vereinbarten vier Direktiven sind implementiert. Die
Unterdrueckung verbleibt in der LSP-Publikation; der Compiler kennt weder
pearl-lsp-Kommentarsyntax noch Diagnosecodes als Unterdrueckungsvorschrift.

**Neutrale Quellsyntax-Metadaten.** SourceSyntaxSite beschreibt einen
aktiven physischen Kommentar, eine vollstaendige Parserproduktion oder
einen einzelnen Praeprozessor-Direktivenrahmen. Die Quelldatei ist dabei
die konkrete Source-Instanz der Ausfuehrung, nicht nur deren URI.
SourceSyntaxCollector zeichnet an bestehenden Parser-Dispatchpunkten
konsumierte Token-Grenzen auf. Er ergaenzt die AST-Struktur, weil die
AST-Knoten nicht allgemein den abschliessenden Trenner repraesentieren.
Keine zweite Grammatik, kein Semikolon-Textscan. Lookahead allein erfasst
keine Produktion. Nur erfolgreich gelieferte, mit Semikolon abgeschlossene
Produktionen ohne neu gemeldete Parserfehler werden als Konstruktion
registriert. Parser-Recovery darf kein spaeteres Ziel ersatzweise waehlen.
Gleich beginnende vollstaendige Konstruktionen werden nach der aeussersten
Grenze ausgewertet; ein Direktivenrahmen hat bei gleichem Start Vorrang.
Externe Direktiven werden mit ihren physischen Zeilengrenzen aufgezeichnet,
interne mit ihren vorhandenen CompilerDirectiveSyntax-Grenzen. Sie erfassen
nie automatisch den bedingten Block oder die inkludierte Datei.

SourceSyntaxProjector projiziert erst nach Abschluss des Compiler-Eingangs
ueber dessen Source-Fragmente in physische Bereiche. Ein indexierter
Fragmentzugriff vermeidet wiederholtes Durchlaufen der Expansion.
Konstruktionen mit wechselnder Source-Instanz, nicht monotoner Zuordnung
oder angeschnittenem generiertem Fragment werden nicht als Ziele geliefert.
Kommentare erfordern exakte, nicht generierte Projektion. Bei extern
praeprozessierten Dateien muss derselbe physische Kommentar in beiden
aktiven lexikalischen Phasen vorhanden sein. Intern inkludierte Dateien
werden direkt ueber die Compilerphase erfasst. Switched-Comment-Payloads
sind keine physischen Suppression-Kommentare. Die Snapshot-Discovery braucht
keine Syntaxprojektion; die regulaere Validierung erfasst sie. AST und
semantische Analysestrukturen bleiben unveraendert. Analysis.sourceSyntax
wird mit dem regulaeren Analyseergebnis transportiert; die
ANALYSIS_RESULT_TRANSPORT_VERSION steigt von 10 auf 11. Die Source-Identitaet
und der physische Bereich werden im bestehenden Source-Graph transportiert.

**LSP-Resolver.** SourceDiagnosticSuppressionResolver arbeitet ausschliesslich
auf dem abgeschlossenen Analyseergebnis. Keine erneute Lexik/Grammatik,
kein Dateizugriff und kein Zugriff auf den momentan selektierten Editor.
Regeln werden pro Source-Instanz und eindeutiger Unit-/Occurrence-Provenienz
gebildet. Bei nicht eindeutiger Provenienz bleiben Warnungen sichtbar.
Regelbereiche sind halboffen und beziehen sich auf den primaeren Startort.
Disable ist idempotent pro Code; enable schliesst genau den offenen Bereich.
Next ueberspringt nur Leerraum und nachweislich aktive physische Kommentare;
kein Ueberspringen ungueltiger Token, inaktiver Direktiven oder Scope-Enden.
Next-line meint die physische Folgezeile nach dem Kommentarende, mit LF,
CRLF und CR. Eine fehlende Folgezeile ist wirkungslos. Ein fehlendes Next-Ziel
ist ein lokaler LSP-Fehler. Bei mehrzeiligen Blockkommentaren ist das Ende
des Kommentars massgeblich. Alle Regeln werden additiv normalisiert. Der
Resolver erzeugt separate LSP-Fehler fuer fehlerhafte Syntax, unbekannte
Codes, fehlendes Next-Ziel und enable ohne disable. Sie werden an der
Publikationsschnittstelle zusammen mit den gemappten Compilerdiagnosen
uebergeben, aber niemals im Compiler-ProblemCollection gespeichert. Die
vier LSP-Codes gehoeren zum gemeinsamen bekannten Codebestand; ihre
Error-Severity verhindert jede Unterdrueckung.

**Makro-Provenienz.** Die Warnungen MacroRedefined und MacroNotDefined
tragen jetzt bei externer Include-Ausfuehrung die Occurrence-ID. Die
bestehende UnusedMacro-Aggregation pro physischer Definitionsstelle bleibt
bestehen. Eine Source-Regel darf deren ungebundenen Warnungsbeitrag nur dann
unterdruecken, wenn alle ausgefuehrten Definitionen der Stelle nachweislich
von passenden lokalen Regeln erfasst sind. Teilweise Unterdrueckung einer
solchen Sammelwarnung fuehrt nicht zu deren Verschwinden. Projektregeln
bleiben hiervon unabhaengig. Bei Ersetzung/Entfernung einer Unit werden
Source-Regeln und Feedback zusammen mit den Diagnosen ersetzt/entfernt.

Praktische Bestaetigung von Paket 05b durch den Anwender am HTTP-Server:
275, 260 und 112 Warnungen je nach Konfiguration; Unused-Abdunkelung bereits
in echtem VS Code bestaetigt. Paket 06 veraendert den HTTP-Server nicht.

Regressionen: 21 neue Integrationstests mit echter Analyse und Transport,
1976/1976 ausgefuehrte Tests insgesamt. Geprueft: Bereichsregeln,
Next-Line mit LF/CRLF/CR, Next mit DCL, PROC, PUT/GET und Praeprozessor,
externe/interne Includes, mehrfache Ausfuehrung, inaktive Bereiche,
Makro-generierte Kommentare, fehlerhafte und dateiuebergreifende Ziele,
Makro-Aggregation, nicht unterdrueckbare Fehler, Dimming und Ersetzung der
Regeln. Globales ts-node, Transpile-only und temporaere LSP-Test-Doubles.
Regulaerer Typecheck/Build und echte Worker-/VS-Code-Integration bleiben
lokal zu bestaetigen; fehlende Projektabhaengigkeiten und vorbestehende
Typecheck-Fehler im FormatListParser. Keine Test-Doubles im Lieferarchiv.

### V0.5.8 Paket 07 - Gesamtpruefung und Abschluss

Die einheitliche Diagnoseunterdrueckung ist funktional abgeschlossen.
Paket 07 aendert keine produktiven Sprachregeln, Policy, Settings,
Transportstrukturen oder Versionsnummer. Die README beschreibt die
endgueltigen drei Settings, die manuelle Umstellung frueherer Test-
installationen und alle vier Kommentardirektiven. Ein offener disable-
Bereich in der einbindenden Datei bleibt nach einem INCLUDE bis enable
oder Dateiende wirksam; in der inkludierten Datei gilt ausschliesslich
deren eigener Kontext. Eine weitere Integration prueft diesen Fall
zusammen mit der additiven Projektunterdrueckung und Wiederpublikation.

Der Diagnosecode-Katalog dokumentiert exakt die 336 Enum-Werte (9 Lexer,
150 Parser, 32 Praeprozessor, 141 Semantik, 4 LSP). 27 Codes besitzen
im aktuellen produktiven Quelltext Warning-Erzeugungsstellen (1 Parser,
3 Praeprozessor, 23 Semantik). Die Kennzeichnung im Katalog ist eine
Quelltextinventur, keine zweite Laufzeitklassifikation. Entscheidend
bleibt ausschliesslich die tatsaechliche Severity in der gemeinsamen
Policy. Insbesondere TimeResolutionLoss ist ein Error. Zwei weitere
Tests vergleichen alle fuenf Enums mit dem Katalog und der Policy und
pruefen die Schweregradgrenze fuer jeden bekannten Code. Kein Wildcard-
Code und keine Unterdrueckung von Error, Information oder Hint.

**HTTP-Referenzanalyse.** Unveraendertes separates Anwenderarchiv
HTTPSERV.tar(4).gz, alle 35 Dateien bytegenau gegen das Archiv geprueft.
Drei Uebersetzungseinheiten, defaultSettings (PowerPC, keine externen
Makros), Dateiaufloesung im externen Linux-Testadapter case-insensitiv
wie fuer die Windows-Pfade des Projekts erforderlich; keine Aenderung
am produktiven Include-Resolver. Keine Kopie von HTTP-Quelltexten im
Repository. Der Testadapter las die Dateien und verwendete Validator,
AnalysisResult-Transport, DiagnosticMapper, CrossUnitUnusedFacts,
SourceDiagnosticSuppressionResolver, DiagnosticPublicationManager und
ProjectDiagnosticSuppressionController. Alle drei Analyseergebnisse
vor/nach Transport identisch (jeweils innerhalb ihrer Transportversion).

Ungefilterte gemappte Diagnosen (Error / Warning / Hint):

    Server/HTTPSERV.P   0 / 195 / 150
    Server/HTTP_INI.P  48 /  11 /   5
    Include/HTTPLIB.P   6 /  24 /  36
    Summe              54 / 230 / 191

Alle 475 Diagnosen des Ausgangsstands (Paket 01) und des aktuellen
Stands stimmen als Multimengen in Meldung, Schweregrad, physischer
URI und Position, Tags und Related Information ueberein. Vergleich
ignoriert nur Diagnosecode und interne Include-Occurrence-ID (bewusst
ergaenzte Metadaten). Alle 475 aktuellen Diagnosen tragen Codes. Die
54 Fehler der beiden weiteren Module sind bereits im Ausgangsstand
vorhanden; sie werden nicht unterdrueckt und sind kein neuer Fehler
der Diagnoseinfrastruktur. Dies ist keine Aussage zur Ursache oder
zur tatsaechlichen RTOS-UH-Kompilierbarkeit dieser beiden Module.

Nach gemeinsamer projektweiter Publikation (ohne explizite Kontextwahl):

    Einstellung                Error  Warning  Hint  Error+Warning
    keine                         54      221   189        275
    disableCharTruncation         54      206   189        260
    disableUnusedSymbol           54       58   350        112
    beide                         54       43   350         97
    Include/** Unused/Makro       54      141   267        195
    alle Regeln entfernt          54      221   189        275
    nur disable-next Version      54      220   190        274

Die Anwenderzahlen 275, 260 und 112 sind damit exakt reproduziert: sie
bezeichnen Fehler plus Warnungen, nicht ausschliesslich Warnungen.
Das korrigiert die diesbezueglich unpraezise Formulierung in den
vorherigen Paketberichten. Die 464 publizierten Diagnosen ohne Regeln
sind gegen Paket 01 als Multimenge identisch (ausser den bewusst neuen
Codes). 15 CHAR- und 163 Unused-Symbol-Warnungen entfallen entsprechend
den Schaltern. 161 der 163 Unused-Symbol-Warnungen werden im eindeutigen
Kontext als Hint mit Unnecessary erhalten; die verbleibenden zwei
liegen in der Uebersicht ohne Abdunkelung. Die Analyseergebnisse bleiben
bei allen Settings-Wechseln exakt unveraendert. Nach Ruecksetzen der
Settings wird die gesamte urspruengliche Publikation wiederhergestellt.

Der einzelne Kommentar vor der bestehenden DCL Version wurde nur in
einer In-Memory-Dokumentversion eingefuegt; keine Datei wurde editiert.
Genau eine Warnung entfaellt, Version behaelt denselben Code und das
Unnecessary-Tag als Hint; Document Highlights und Referenzsuche
liefern weiterhin je einen Treffer. Entfernen des Kommentars stellt
auch hier die gesamte vorherige Publikation wieder her. Physische
Zeilenpositionen verschieben sich beim Einfuegen naturgemaess. Die
visuelle Hint-Abdunkelung und die drei Konfigurationszahlen wurden
bereits vom Anwender im echten VS Code bestaetigt (Pakete 05a/05b).

**Regression und Grenzen der Abnahme.** Abschliessender Lauf ueber
224 Testdateien (227 vorhanden, drei Worker-Integrationsdateien
separat): 2136/2136 bestandene Testfaelle einschliesslich aller 173
Originalcompilerproben und der drei neuen Abschlussregressionen.
Die Originalproben behalten ihre bisherigen expliziten Erwartungen;
keine Verallgemeinerung zu vollstaendiger Sprachkompatibilitaet.
Die Provider-Paritaet (Hover, Definition, Referenzen, Highlights,
Folding, Signaturhilfe, Kontextwahl, semantische Tokens) ist enthalten.
Globales ts-node / Transpile-only, externe minimale LSP-Konstanten und
TextDocument-Testadapter; keine regulaeren Projektabhaengigkeiten.
Ein frueherer Gesamtlauf mit unvollstaendigen Adaptern hatte 2124
bestandene und acht durch fehlende Abhaengigkeiten/Adapter blockierte
Testfaelle, eine nicht geladene Provider-Suite. Mit ergaenzten Adaptern
bestanden auch die Konfigurationsregistrierung und die Provider-Suite.
In diesem zweiten Lauf bestanden fuenf echte Worker-Szenarien mit
externen Adaptern, einschliesslich Closed-World-Analyse, Fehlererholung,
interner Includes, paralleler Requests und vier Workern beim Oeffnen
eines Includes. Der Lauf wurde im weiteren Vier-Worker-Pool-Test durch
das Umgebungslimit beendet; der nachfolgende Acht-Worker-Pool-Test
wurde damit nicht abschliessend geprueft. Keine Addition ueberlappender
Testlaeufe. Die regulaere Worker-Bundle-/VS-Code-Abnahme bleibt lokal.

Vergleichender globaler TypeScript-Check gegen Paket 01: 1118 gegen
1114 Ausgabezeilen; alle elf neu hinzukommenden Meldungszeilen sind
fehlende LSP-Moduldeklarationen an neuen Importstellen (TS2307), 15
bisherige Meldungszeilen entfallen. Kein regulaerer erfolgreicher
Typecheck oder Build; vorbestehende Fehler und fehlende npm-Module
bleiben offen. Die externe Testinfrastruktur ist nicht im Lieferarchiv.

Der funktionale Entwicklungsumfang von V0.5.8 ist damit abgeschlossen;
die lokale Freigabe mit den Originalabhaengigkeiten bleibt vorbehalten.

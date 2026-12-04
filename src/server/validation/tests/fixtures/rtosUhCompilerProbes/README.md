# Original-Compilerproben RTOS-UH – V0.5.1, Paket 07

Quelle: das Projektarchiv `PREPRO.tar.gz` (im Chat als `PREPRO.tar(1).gz`
übergeben), mit Originalquellen, Listings, Begleittexten und RUNTEST-Skripten.
Die Listings stammen vom **PowerPC-RTOS-PEARL90-16.7-M**, 02.12.2026.
Die Rundennamen (auch `PREPROZ9` und `PREPROZ10`) sowie die ursprünglichen
Dateinamen, Inhalte und Zeilenenden werden unverändert beibehalten.
`.gitattributes` verhindert eine automatische Normalisierung der Originale.

| Verzeichnis | Proben | Anzahl | Schwerpunkt |
|---|---|---:|---|
| PREPROC5 | I00–I02 | 3 | Compilerfamilienkonstanten |
| PREPROC6 | J00–J03 | 4 | Inaktive Compilerbereiche |
| PREPROC7 | K00–K19 | 20 | REF-Literale und Ergebnistypen |
| PREPROC8 | L00–L28 | 29 | INV-Schutz und Referenztransfer |
| PREPROZ9 | M00–M33 | 34 | IDENT, NIL, Einbaufunktionen, Labels, ALT, Literalparameter |
| PREPROZ10 | N00–N09 | 10 | Schaltbare Kommentare |
| Gesamt | | 100 | |

Die `.LP`-Dateien sind gemessene Referenzergebnisse. Die Erwartungen in den
originalen `README.txt` sind dagegen vorläufige Hypothesen und keine Orakel.
Die RUNTEST-Skripte dokumentieren den ursprünglichen Versuchsaufbau. Sie
werden vom LSP-Test nicht ausgeführt; die PEARL-Programme werden weder in
Maschinencode übersetzt noch gestartet. `SWITCH.INC` gehört zu N09 und steht
im lokalen Testresolver zur Verfügung, darf dort aber nicht angefordert werden.

## Automatische Auswertung

Vom Repository-Root aus:

```sh
npx tsx --test src/server/validation/tests/rtosUhCompilerProbes.test.ts
```

Die Testsuite gehört außerdem zur bestehenden Suche nach `*.test.ts` in
`run-tests.sh`. Sie verwendet für jede Übersetzungseinheit den produktiven
`Validator`, mit expliziter Compilerfamilie `powerpc`, ohne externe Makros
und ohne Workspace-Abhängigkeit. Sie vergleicht die Fehlerzeilen aus dem
Listing mit den auf Originalquellen abgebildeten Fehlerorten des Validators.
Die Listing-Summen werden gegen die Fehlermarker geprüft. Zusätzlich werden
semantische Fehlercodes und nicht auf Symbolnutzung bezogene semantische
Warnungscodes ausdrücklich erwartet; die Warnungen müssen auch in den
Validator-Problemen erscheinen. Hinweise zu inaktiven Bereichen sowie
Unused-/Read-/Write-Analysen sind nicht Gegenstand des Compilervergleichs.
Für die Präprozessorproben werden auch ausgewählte Konstanten und
nicht ausgeführte Direktiven geprüft. Die fokussierten AST- und Semantiktests
in den jeweiligen Fachverzeichnissen bleiben bestehen.

## Bewusste Abweichungen und offene Befunde

- **J01:** RTOS-UH meldet Fehler in Zeile 11 und 14. Unser Parser meldet
  zusätzlich das bereits nicht passende ELSE in Zeile 12. Das ist eine
  explizit dokumentierte Recovery-Abweichung, keine generelle Toleranz.
- **K12, K13, K14, K16, K18, K19, L23:** Der Compiler lehnt den REF-INV-
  Ergebnistyp ab und bricht mit zwei Folgefehlern ohne Modulsummary ab.
  Der LSP meldet ausschließlich den primären Fehler am Prozedurkopf
  (`semantic.invariant-reference-result`). Abbruch und Folgefehler werden
  nicht als reguläre Compiler-Fehlersumme interpretiert.
- **M30:** RTOS-UH lehnt die Übergabe eines CHAR-Literals an den schreibbaren
  generischen REF-Parameter ab. Wegen der widersprüchlichen Beobachtung in
  `Regression24.P` war die Diagnose vorläufig eine Warnung (Paket 02).
  TEST11/O00–O05/O12 bestätigen M30; seit Runde 11, Paket 01 ist
  `semantic.mutable-reference-to-character-literal` ein Fehler.
  Der ursprüngliche Regression24-Quelltext bleibt unverändert.
- **L05, L07, L20, L26, L28, M01, M03, M04, M16, M23–M28:** Der Compiler
  akzeptiert, der LSP warnt zusätzlich vor Schutzverlust, NIL oder
  konkurrierenden/mehrfachen ALT-Angaben. I01/I02 erhalten zusätzlich die
  vorhandenen Hinweise zu fehlenden P-/SC-Einstellungen als Warnungen.

Die Vergleichsergebnisse sind keine Aussagen über das Laufzeitverhalten der
Programme. Runde 1–4 und weitere nicht übergebene Originalproben sind in
diesem Bestand nicht enthalten. Die vorhandenen älteren Regressionstests
unter `semantic/tests/fixtures` werden weder ersetzt noch umgedeutet.

## Weitere Runden aufnehmen

Originalquellen und Listings gemeinsam in einem neuen Rundenverzeichnis
ablegen, die explizite Rundenliste im Test ergänzen, Compilerfamilie und
Listingformat prüfen und die fachlich begründeten Diagnoseerwartungen
festlegen. Ein neuer Befund oder eine Abweichung muss einzeln erklärt werden;
keine automatische Aktualisierung von Erwartungen aus LSP-Ausgaben.

## Vermessene Runde 11 (V0.5.2)

Quelle: `TEST11.tar.gz`, Originalcompiler PowerPC-RTOS-PEARL90-16.7-M,
03.12.2026. Die zwei Verzeichnisse besitzen jeweils eigene O-Nummern:

| Verzeichnis | Proben | Fehlerfrei | Fehler | Abbruch |
|---|---:|---:|---:|---:|
| OPERATOR11 | 36 | 20 | 13 | 3 |
| TEST11 | 13 | 2 | 9 | 2 |

Die 36 vorhandenen OPERATOR11-Quellen, README und RUNTEST sind bytegenau
identisch mit den zurueckgegebenen Dateien. Die 36 Listings und die gesamte
zweite Versuchsreihe TEST11 (13 Quellen, 13 Listings, README, RUNTEST) sind
unveraendert hinzugekommen. Die originalen README.txt sind historische
Fragestellungen; insbesondere die Angabe noch fehlender Listings ist
kein aktueller Status. `assertRound11Listing()` prueft auch die Zuordnung
der im Listing wiedergegebenen Quelltextzeilen. Ein Abbruch hat keine
regulaere Fehlersumme; nur die primaere Fehlerzeile ist Vergleichsziel.

Die 100 Proben der Runden 5–10 bleiben in `rtosUhCompilerProbes.test.ts`.
Die gemessenen Runden-11-Ergebnisse und die expliziten gegenwaertigen
LSP-Erwartungen werden getrennt geprueft:

```sh
npx tsx --test src/server/validation/tests/rtosUhCompilerProbes.test.ts \
  src/server/validation/tests/rtosUhOperatorProbes.test.ts \
  src/server/validation/tests/rtosUhReferenceProbes11.test.ts
```

Bei der Aufnahme waren 14 Operatorproben und 8 REF-Proben als `OPEN`
gekennzeichnet. Seit Runde 11, Paket 01 sind die 8 REF-Abweichungen in
TEST11 auf Ebene der primaeren Fehlerzeilen behoben. Die verbleibenden
14 Operatorproben vergleichen den gemessenen Befund mit der gegenwaertigen,
davon abweichenden Implementierung. Die Tests sollen auch bei einer beabsichtigten Behebung
fehlschlagen, bis der betreffende Eintrag fachlich ueberarbeitet ist. Es
handelt sich nicht um freigegebene Kompatibilitaetsausnahmen. Die
Original-Listings werden bei der Behebung nicht geaendert. Bei O09 ist die
Fehlerzeile identisch, aber die Ursache (Mehrdeutigkeit oder kein
Typmatch) noch nicht abschliessend geklaert. Bindungserwartungen aus
V0.5.2 sind keine gemessenen Compiler-Bindungsidentitaeten.

OPERATOR11: O06/O07/O08/O09/O33/O34 unterscheiden sich von einer allgemeinen
PROC-Konversionsrangfolge; O13/O14/O16/O17 erfordern Typ-Identitaets- und
Auswahlkontrollen; O22/O23 erweitern die temporaere IDENT-Regel nur fuer
Operatoranwendungen; O28/O31/O32 beanstanden bereits die Deklaration;
O30 bestaetigt NE als Alias von /=. TEST11: O00–O05/O12 bestaetigen M30,
O06 ist der akzeptierte REF-INV-Literal-Kontrollfall; O07–O09 und O11
bestaetigen die bisherige Ergebnistyppruefung. O10 kombiniert einen
monadischen Operator mit geschuetztem REF-Ergebnis und ist deshalb mit
einer dyadischen Kontrollprobe weiter zu isolieren.

Der Quelltext des HTTP-Servers bleibt ausserhalb des Bestands. Die
Aufnahme der Messungen aendert keine produktiven Sprachregeln.

Runde 11, Paket 01: TEST11/O00-O05/O12 und M30 erwarten nun die
Fehlerdiagnose fuer schreibbare generische REF-Literalparameter.
TEST11/O10 erwartet den primaeren Ergebnistypfehler. Die gemeinsame
Ergebnistyppruefung gilt auch fuer dyadische Operatoren; eine separate
RTOS-UH-Kontrollprobe steht noch aus. Alle Originaldateien bleiben erhalten.

Runde 11, Paket 02: O30 ist behoben; NE bindet an die /= Deklaration.
Es verbleiben 13 OPEN-Faelle in OPERATOR11. Die weiteren fuenf
Vergleichsaliasse werden konsistent zur Standardoperatorsemantik behandelt,
aber noch nicht durch eigene Original-Compilerproben belegt.

Runde 11, Paket 03: O22 und O23 sind behoben; temporaere skalare
Operatorergebnisse und direkte Funktionsresultate koennen an geschuetzte
IDENT-Operatorparameter uebergeben werden. O21 und O24 bleiben Fehler.
Es verbleiben 11 OPEN-Faelle in OPERATOR11. Die Verallgemeinerung auf
weitere skalare Ergebnistypen ist noch nicht separat empirisch abgesichert.

Runde 11, Paket 04: O28/O31/O32 werden am Deklarationsort beanstandet.
Die ungueltigen Ueberladungen werden nicht registriert; die ungueltige
Anwendung in Zeile 15 bleibt eine zusaetzliche Diagnose. Bei den drei
abgebrochenen Originalcompilierungen wird die primaere Fehlerzeile
verglichen, nicht die Recovery-Kaskade. Weitere monadische Symbolnamen
bleiben bis zu isolierten Compilerproben vorlaeufig zulaessig.
Es verbleiben 8 OPEN-Faelle in OPERATOR11.

Runde 11, Paket 05 (Messvorbereitung): `OPERATOR12` enthaelt 24 neue
Quellen P00-P23 und RUNTEST/README.txt. Noch keine Original-Listings.
Die gemessenen Runden 5-11 umfassen weiterhin 149 Programme; die acht
OPEN-Faelle in OPERATOR11 bleiben unveraendert. `LSP-BASELINE.md` ist
nur eine Momentaufnahme der jetzigen Diagnose- und Bindungsresultate,
keine Erwartung an den Originalcompiler. Nach Rueckgabe der Listings
Quelltextidentitaet pruefen und jede Probe in die gemessene Testsuite
aufnehmen. Der HTTP-Server bleibt ausserhalb dieses Bestands.

Runde 12 (Originalmessungen vom 04.12.2026): Alle 24 Quellen sind
bytegenau identisch zur Messvorbereitung, alle LP-Dateien unveraendert
uebernommen. MEASURED-RESULTS.md enthaelt den zeilenbezogenen Vergleich
mit V0.5.6 und die Befunde. rtosUhOperatorProbes12.test.ts prueft alle
Originalpaare, den expliziten OPEN-Status und den aktuellen LSP-Stand
(Codes, Bindungsidentitaeten und Transport). 20 neue OPEN-Faelle,
vier Uebereinstimmungen der Fehlerzeilen (bei P20 primaere Zeile).
Insgesamt 173 Originalprogramme, davon 28 OPEN-Faelle einschliesslich
der acht aus OPERATOR11. Keine produktive Regelaenderung; HTTP-Server
bleibt ausserhalb des Bestands.

## Abschluss V0.5.8

Die vorstehenden OPEN-Zahlen dokumentieren den jeweiligen historischen
Stand. Nach V0.5.8/Paket 04 stimmen alle 173 Originalprogramme in den
Fehlerzeilen bzw. bei abgebrochener Originalkompilation im Primaerfehler
ueberein. OPERATOR11 (36 Proben) und OPERATOR12 (24 Proben) haben keine
offenen Fehlerzeilenabweichungen mehr. Die Originalquellen, Listings,
RUNTEST-Skripte und historischen Messberichte bleiben unveraendert.

Die beiden Operator-Testsuiten pruefen zusaetzlich jeden statisch
gebundenen Operatorversuch gegen den SemanticCallIndex, einschliesslich
identischer SourceValue-Zielidentitaet, accepted/notAccepted und
Incoming-/Outgoing-Zuordnung vor und nach AnalysisResult-Transport.
Insbesondere O19/O21/O33/O34 sowie P12/P14 behalten das ausgewaehlte
Ziel trotz abgelehntem Transfer. O24 hat dagegen einen erfolgreichen
Operatortransfer und einen nachfolgenden fehlerhaften PROC-Transfer.
Diese Bindungs- und Status-Erwartungen sind LSP-Regressionserwartungen,
keine aus den Listings ausgelesenen Compiler-Bindungsidentitaeten.

Die Uebereinstimmung der Fehlerzeilen ist kein Beweis vollstaendiger
Sprach- oder Laufzeitkompatibilitaet. Nicht vermessen sind unter anderem
weitere REF-/DATION-/Virtual-Array-Operanden, die Prioritaet zwischen
verschachtelten Scopes sowie IDENT-Transfers verschiedener Praezisionen
innerhalb einer skalaren Klasse. Der HTTP-Server bleibt getrennt.

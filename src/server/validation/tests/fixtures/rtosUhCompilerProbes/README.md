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
  `Regression24.P` verbleibt bis zu weiteren Compilerproben bewusst die
  Warnung `semantic.mutable-reference-to-character-literal` (Paket 02).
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

## Vorbereitete Runde 11: Operatoren (V0.5.2)

`OPERATOR11` enthält 36 neue, eigenständige Versuchsprogramme (O00–O35)
mit `RUNTEST` und einer Beschreibung der jeweiligen Fragestellung. Es gibt
noch keine gemessenen `.LP`-Dateien; die Runde ist daher **nicht** Teil der
obigen 100 Original-Compilerproben oder ihres Listing-Orakels.

Auf RTOS-UH in das Rundenverzeichnis wechseln und `EX RUNTEST` ausführen.
Das Skript verwendet wie die bisherigen Runden `P ... CO=NO` und sammelt
für jede Probe ein Listing. Die Programme nicht starten, insbesondere
nicht die Rekursionsprobe O27. Alle Listings, auch die fehlgeschlagenen
Übersetzungen, werden für die Auswertung benötigt.

Bis dahin prüft eine getrennte Testsuite ausschließlich die ausdrücklich
festgelegten vorläufigen LSP-Erwartungen, einschließlich der Identität
gewählter Operatorüberladungen vor und nach dem Worker-Transport:

```sh
npx tsx --test src/server/validation/tests/rtosUhOperatorProbes.test.ts
```

Die Tests sind kein Nachweis der Übereinstimmung mit RTOS-UH. Änderungen
nach Vorlage der Listings sind ausdrücklich zu erwarten. Die Rundenliste
des Listing-Orakels bleibt bis zur Auswertung unverändert. Die Dateien in
`OPERATOR11` sind neue Proben und keine übernommenen HTTP-Server-Quellen.

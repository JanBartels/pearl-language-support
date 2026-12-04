# OPERATOR12 – Originalmessungen vom 04.12.2026

PowerPC-RTOS-PEARL90-16.7-M, CO=NO, keine Ausfuehrung. Alle 24 P-Dateien
sind bytegenau identisch mit der Messvorbereitung. LP unveraendert.
Vergleich mit rekonstruiertem V0.5.6-Schlussstand. Bei P20/P22 nur
primaere Fehlerzeile vergleichen; Recovery-Marker bleiben dokumentiert.
20 OPEN-Faelle, vier Uebereinstimmungen der Fehlerzeilen (P00, P20, P21,
P23). Uebereinstimmung ist kein Nachweis aller Bindungsentscheidungen.

| Probe | Original-ERROR-Zeilen | LSP-Fehlerzeilen | Status |
|---|---|---|---|
| P00 | 26, 27 | 26, 27 | matches |
| P01 | 20, 21 | - | FIXED class boundary |
| P02 | 24, 25 | 22, 23, 24, 25 | FIXED class instead of exact precision |
| P03 | 19, 20 | 22, 23 | FIXED class boundary |
| P04 | 22, 24, 26 | 22, 23, 25 | First declaration in same FIXED class |
| P05 | 21, 23, 25 | 22, 23, 25 | Reversed declaration order |
| P06 | 20 | 19, 20 | First of identical operand signatures |
| P07 | 19 | 19, 20 | Reversed identical operand signatures |
| P08 | 22, 24 | 22, 23 | Scalar alias is not preferred |
| P09 | 21, 23 | 22, 23 | Reversed scalar alias order |
| P10 | 24, 25 | 22, 23, 24, 25 | Named STRUCT alias chain identity |
| P11 | 10, 15, 16 | - | Anonymous STRUCT identity and return |
| P12 | 19 | 18 | Selection precedes IDENT validation |
| P13 | - | 18 | First VALUE candidate |
| P14 | 18 | 17 | Selection precedes INV validation |
| P15 | - | 17 | First INV candidate |
| P16 | 20 | 19, 20 | First IDENT candidate |
| P17 | 19 | 19, 20 | First VALUE candidate |
| P18 | - | 20 | FLOAT precision matching |
| P19 | 23, 25, 26, 28 | 28 | Exact CHAR and BIT lengths |
| P20 | 10, 11, 12 (abort) | 10 | matches |
| P21 | - | - | matches |
| P22 | 9, 10, 11 (abort) | - | Unsupported monadic plus |
| P23 | - | - | matches |

## Befunde und Grenzen

- P00-P03: FIXED(1..15) und FIXED(16..31) passen innerhalb der jeweils
  gemessenen Klasse unabhaengig von der Praezision, nicht klassenuebergreifend.
- P04-P09, P16-P17: Die Resultatzeugen sprechen fuer die zuerst
  deklarierte typgleiche Ueberladung. Weder Praezision, skalarer Alias,
  Resultatkontext noch IDENT/VALUE praemieren spaetere Deklarationen.
- P12-P15: Die erste typgleiche Deklaration wird vor Transferpruefung
  ausgewaehlt. Fehler bei IDENT/INV fuehren nicht zur Suche nach einer
  spaeteren passenden Deklaration. Die Umkehrproben sind akzeptiert.
- P10: Alias-Kette zu Pair in beiden Richtungen akzeptiert; Other bleibt
  trotz gleichen Layouts verschieden. P11: Anonymer STRUCT-Formaltyp
  akzeptiert weder den benannten noch den separat anonym deklarierten
  Aktualtyp; auch RETURN(A) scheitert. Keine allgemeine Aenderung der
  STRUCT-Zuweisungskompatibilitaet allein aus dieser Operatorprobe.
- P18: FLOAT(24) und FLOAT(53) passen in beiden Richtungen. Keine
  Aussage ueber alle Praezisionen oder gemischte FIXED/FLOAT-Operanden.
- P19: CHAR(3) und BIT(8) verlangen in den gemessenen Faellen exakte
  Laenge, kein implizites Kuerzen oder Auffuellen bei der Auswahl.
- P20/P21: Dyadisches REF INV-Ergebnis unzulaessig, REF ohne INV erlaubt.
- P22: Monadisches Plus bereits in der Deklaration abgelehnt.
- P23: Alle fuenf zusaetzlichen Vergleichsaliasse akzeptiert; NE war
  bereits in O30 gemessen.

Die aus Resultatzeugen erschlossene Auswahl ist kein direkter Symbol-
oder Maschinencode-Nachweis. Sichtbarkeitsregeln in verschachtelten
Scopes, weitere monadische Operatoren und andere Operandentypen sind
nicht durch diese Proben belegt. LSP-BASELINE.md bleibt historische
Momentaufnahme der Messvorbereitung. Die neue Testsuite erfasst die
heutige Abweichung explizit, ohne produktive Regeln zu veraendern.

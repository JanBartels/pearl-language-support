# OPERATOR12 – ungemessener Ausgangsstand

Momentaufnahme des produktiven Validators nach Runde 11, Paket 04, mit `compilerFamily: powerpc` und leeren Makros. Die Quelle jeder Probe entspricht bytegenau dem Compilerarchiv. Keine Original-Listings vorhanden. Die Werte sind ausdrücklich **keine Soll-Erwartungen für RTOS-UH**.

Fehler sind Quelltextzeilen, Bindungen sind `Anwendungszeile → Deklarationszeile`. Warnungen zur Symbolnutzung werden hier nicht aufgelistet.

| Probe | Fehlerzeilen | Bindungen |
|---|---|---|
| P00.P | 26, 27 | 21 → 9, 22 → 9, 23 → 9, 24 → 9, 25 → 9 |
| P01.P | – | 20 → 9, 21 → 9, 22 → 9, 23 → 9, 24 → 9, 25 → 9 |
| P02.P | 22, 23, 24, 25 | 20 → 9, 21 → 9 |
| P03.P | 22, 23 | 19 → 9, 20 → 9, 21 → 9 |
| P04.P | 22, 23, 25 | 21 → 9, 22 → 9, 23 → 12, 24 → 12, 25 → 12, 26 → 12 |
| P05.P | 22, 23, 25 | 21 → 12, 22 → 12, 23 → 9, 24 → 9, 25 → 9, 26 → 9 |
| P06.P | 19, 20 | – |
| P07.P | 19, 20 | – |
| P08.P | 22, 23 | 21 → 10, 22 → 10, 23 → 13, 24 → 13 |
| P09.P | 22, 23 | 21 → 13, 22 → 13, 23 → 10, 24 → 10 |
| P10.P | 22, 23, 24, 25 | – |
| P11.P | – | 15 → 9, 16 → 9 |
| P12.P | 18 | 19 → 12 |
| P13.P | 18 | 19 → 9 |
| P14.P | 17 | 18 → 12 |
| P15.P | 17 | 18 → 9 |
| P16.P | 19, 20 | – |
| P17.P | 19, 20 | – |
| P18.P | 20 | 19 → 9, 21 → 12, 22 → 12 |
| P19.P | 28 | 23 → 9, 24 → 9, 25 → 9, 26 → 12, 27 → 12 |
| P20.P | 10 | – |
| P21.P | – | – |
| P22.P | – | – |
| P23.P | – | 27 → 9, 28 → 9, 29 → 12, 30 → 12, 31 → 15, 32 → 15, 33 → 18, 34 → 18, 35 → 21, 36 → 21 |

## Diagnosemeldungen im Ausgangsstand

**P00.P**
- Zeile 26: Unzulässige Operandentypen für Operator '+'.
- Zeile 27: Unzulässige Operandentypen für Operator '+'.

**P02.P**
- Zeile 22: Unzulässige Operandentypen für Operator '+'.
- Zeile 23: Unzulässige Operandentypen für Operator '+'.
- Zeile 24: Unzulässige Operandentypen für Operator '+'.
- Zeile 25: Unzulässige Operandentypen für Operator '+'.

**P03.P**
- Zeile 22: Unzulässige Operandentypen für Operator '+'.
- Zeile 23: Unzulässige Operandentypen für Operator '+'.

**P04.P**
- Zeile 22: Zuweisung: erwartet BIT, erhalten Pair.
- Zeile 23: Zuweisung: erwartet Pair, erhalten BIT.
- Zeile 25: Zuweisung: erwartet Pair, erhalten BIT.

**P05.P**
- Zeile 22: Zuweisung: erwartet BIT, erhalten Pair.
- Zeile 23: Zuweisung: erwartet Pair, erhalten BIT.
- Zeile 25: Zuweisung: erwartet Pair, erhalten BIT.

**P06.P**
- Zeile 19: Mehrdeutige Überladung für Operator '+'.
- Zeile 20: Mehrdeutige Überladung für Operator '+'.

**P07.P**
- Zeile 19: Mehrdeutige Überladung für Operator '+'.
- Zeile 20: Mehrdeutige Überladung für Operator '+'.

**P08.P**
- Zeile 22: Zuweisung: erwartet BIT, erhalten Pair.
- Zeile 23: Zuweisung: erwartet Pair, erhalten BIT.

**P09.P**
- Zeile 22: Zuweisung: erwartet BIT, erhalten Pair.
- Zeile 23: Zuweisung: erwartet Pair, erhalten BIT.

**P10.P**
- Zeile 22: Unzulässige Operandentypen für Operator '+'.
- Zeile 23: Unzulässige Operandentypen für Operator '-'.
- Zeile 24: Unzulässige Operandentypen für Operator '+'.
- Zeile 25: Unzulässige Operandentypen für Operator '-'.

**P12.P**
- Zeile 18: Mehrdeutige Überladung für Operator '+'.

**P13.P**
- Zeile 18: Mehrdeutige Überladung für Operator '+'.

**P14.P**
- Zeile 17: Mehrdeutige Überladung für Operator '+'.

**P15.P**
- Zeile 17: Mehrdeutige Überladung für Operator '+'.

**P16.P**
- Zeile 19: Mehrdeutige Überladung für Operator '+'.
- Zeile 20: Mehrdeutige Überladung für Operator '+'.

**P17.P**
- Zeile 19: Mehrdeutige Überladung für Operator '+'.
- Zeile 20: Mehrdeutige Überladung für Operator '+'.

**P18.P**
- Zeile 20: Unzulässige Operandentypen für Operator '+'.

**P19.P**
- Zeile 28: Unzulässige Operandentypen für Operator '-'.

**P20.P**
- Zeile 10: REF INV ist als Ergebnistyp einer Prozedur oder eines Operators in RTOS-UH nicht zulässig.


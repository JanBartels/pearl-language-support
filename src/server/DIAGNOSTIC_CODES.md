# Diagnosecode-Katalog – V0.5.8, Abschluss Paket 07

Die Codes sind sprach- und meldungstextunabhängige, stabile Identitäten.
Die Quelle der Wahrheit sind die fünf TypeScript-Enums. Diese Liste dokumentiert den aktuellen Bestand; die Unterdrückungsentscheidung liegt ausschließlich in der DiagnosticSuppressionPolicy.
Neue Diagnosen erhalten ihren Code an der Erzeugungsstelle. Die generischen ParserBase-Erwartungen klassifizieren die erwartete Tokenart bzw. ein einzelnes Trennzeichen, nicht den frei formulierbaren Meldungstext.

## lexer (9)

Quelle: `lexer/lexerDiagnosticCode.ts`.

| Code | Schweregrad |
| --- | --- |
| `lexer.compiler-directive-in-switched-comment` | Error |
| `lexer.expected-exponent-digits` | Error |
| `lexer.expected-hex-literal` | Error |
| `lexer.invalid-hex-digit-sequence` | Error |
| `lexer.invalid-hex-literal` | Error |
| `lexer.invalid-numeric-literal` | Error |
| `lexer.unexpected-character` | Error |
| `lexer.unterminated-block-comment` | Error |
| `lexer.unterminated-string-literal` | Error |

## parser (150)

Quelle: `parser/parserDiagnosticCode.ts`.

| Code | Schweregrad |
| --- | --- |
| `parser.basic-transfer-by-not-supported` | Error |
| `parser.binary-transfer-array-segment-not-supported` | Error |
| `parser.case-alt-after-out` | Error |
| `parser.compiler-include-not-at-line-start` | Error |
| `parser.conditional-expression-not-supported` | Error |
| `parser.continue-priority-not-allowed` | Error |
| `parser.cyclic-start-condition-not-allowed` | Error |
| `parser.dation-array-not-allowed` | Error |
| `parser.dation-control-rst-not-supported` | Error |
| `parser.declaration-after-statement` | Error |
| `parser.declaration-in-conditional-branch` | Error |
| `parser.duplicate-ref-inv` | Error |
| `parser.duplicate-tasking-frequency-limit` | Error |
| `parser.empty-format-arguments` | Error |
| `parser.expected-assignment-target` | Error |
| `parser.expected-binary-transfer-format` | Error |
| `parser.expected-binary-transfer-status-variable` | Error |
| `parser.expected-bit-literal` | Error |
| `parser.expected-body-end` | Error |
| `parser.expected-call-argument` | Error |
| `parser.expected-case-clause` | Error |
| `parser.expected-case-fin` | Error |
| `parser.expected-case-range-bound` | Error |
| `parser.expected-case-value` | Error |
| `parser.expected-closing-bracket` | Error |
| `parser.expected-closing-parenthesis` | Error |
| `parser.expected-colon` | Error |
| `parser.expected-comma` | Error |
| `parser.expected-compiler-constant-expression` | Error |
| `parser.expected-compiler-directive-terminator` | Error |
| `parser.expected-compiler-include-path` | Error |
| `parser.expected-constant-fixed-expression` | Error |
| `parser.expected-constant-fixed-factor` | Error |
| `parser.expected-constant-fixed-term` | Error |
| `parser.expected-control-variable` | Error |
| `parser.expected-data-type` | Error |
| `parser.expected-dation` | Error |
| `parser.expected-dation-control-option` | Error |
| `parser.expected-declaration` | Error |
| `parser.expected-declaration-attribute` | Error |
| `parser.expected-declaration-colon` | Error |
| `parser.expected-dimension-bounds` | Error |
| `parser.expected-duration-unit` | Error |
| `parser.expected-equals` | Error |
| `parser.expected-expression` | Error |
| `parser.expected-floating-point-literal` | Error |
| `parser.expected-formal-parameter` | Error |
| `parser.expected-formal-parameter-separator` | Error |
| `parser.expected-format` | Error |
| `parser.expected-format-expression` | Error |
| `parser.expected-format-name` | Error |
| `parser.expected-format-repetition-count` | Error |
| `parser.expected-format-variable` | Error |
| `parser.expected-hex-digit-sequence` | Error |
| `parser.expected-hex-literal` | Error |
| `parser.expected-hex-number` | Error |
| `parser.expected-identifier` | Error |
| `parser.expected-idf-expression` | Error |
| `parser.expected-if-fin` | Error |
| `parser.expected-if-then` | Error |
| `parser.expected-initial-value` | Error |
| `parser.expected-integer-literal` | Error |
| `parser.expected-integer-value` | Error |
| `parser.expected-interrupt-name` | Error |
| `parser.expected-io-data-object` | Error |
| `parser.expected-io-destination` | Error |
| `parser.expected-io-direction` | Error |
| `parser.expected-io-segment-colon` | Error |
| `parser.expected-io-segment-index` | Error |
| `parser.expected-io-segment-upper-index` | Error |
| `parser.expected-keyword` | Error |
| `parser.expected-labeled-statement` | Error |
| `parser.expected-literal-precision` | Error |
| `parser.expected-modend-terminator` | Error |
| `parser.expected-number-literal` | Error |
| `parser.expected-opening-bracket` | Error |
| `parser.expected-opening-parenthesis` | Error |
| `parser.expected-operand` | Error |
| `parser.expected-operator` | Error |
| `parser.expected-operator-name` | Error |
| `parser.expected-operator-parameter-list` | Error |
| `parser.expected-operator-result-type` | Error |
| `parser.expected-parameter-type` | Error |
| `parser.expected-proc-attribute` | Error |
| `parser.expected-procedure-result-type` | Error |
| `parser.expected-processor-designation` | Error |
| `parser.expected-referenced-type` | Error |
| `parser.expected-repeat` | Error |
| `parser.expected-scheduled-task-operation` | Error |
| `parser.expected-sema-name` | Error |
| `parser.expected-semaset-comma` | Error |
| `parser.expected-semaset-value` | Error |
| `parser.expected-semicolon` | Error |
| `parser.expected-setline-integer` | Error |
| `parser.expected-signature-parameter` | Error |
| `parser.expected-signature-parameter-separator` | Error |
| `parser.expected-specification` | Error |
| `parser.expected-specification-attribute` | Error |
| `parser.expected-string-literal` | Error |
| `parser.expected-structure-component-name` | Error |
| `parser.expected-structure-component-separator` | Error |
| `parser.expected-structure-component-type` | Error |
| `parser.expected-synchronization-object` | Error |
| `parser.expected-system-name` | Error |
| `parser.expected-tofixed-constant` | Error |
| `parser.expected-transfer-direction` | Error |
| `parser.expected-type-definition` | Error |
| `parser.global-after-init` | Error |
| `parser.global-module-name-not-supported` | Error |
| `parser.incompatible-tasking-start-conditions` | Error |
| `parser.init-not-allowed-in-specification` | Error |
| `parser.integer-out-of-range` | Error |
| `parser.invalid-binary-transfer-format` | Error |
| `parser.invalid-clock-seconds` | Error |
| `parser.invalid-compiler-constant-operator` | Error |
| `parser.invalid-duration-unit-order` | Error |
| `parser.invalid-duration-unit-value` | Error |
| `parser.invalid-expression-operator` | Error |
| `parser.invalid-format-argument-count` | Error |
| `parser.invalid-hex-digit-sequence-length` | Error |
| `parser.invalid-hex-literal-length` | Error |
| `parser.invalid-initial-value-sign` | Error |
| `parser.invalid-operator-parameter-count` | Error |
| `parser.invalid-repetition-clause-order` | Error |
| `parser.invalid-virtual-dimensions` | Error |
| `parser.missing-activate-task-name` | Error |
| `parser.missing-case-alternative` | Error |
| `parser.missing-resume-start-condition` | Error |
| `parser.missing-tasking-frequency` | Error |
| `parser.mixed-case-alternative-forms` | Error |
| `parser.preset-not-allowed-in-specification` | Error |
| `parser.repeated-case-out` | Error |
| `parser.shell-command-outside-shellmodule` | Error |
| `parser.superfluous-semicolon` | Warning |
| `parser.tasking-start-condition-not-allowed` | Error |
| `parser.unexpected-compiler-directive-token` | Error |
| `parser.unexpected-compiler-include-text` | Error |
| `parser.unexpected-conditional-clause` | Error |
| `parser.unexpected-expression-token` | Error |
| `parser.unexpected-repetition-header-token` | Error |
| `parser.unexpected-scheduling-clause` | Error |
| `parser.unexpected-token-before-module` | Error |
| `parser.unknown-compiler-control` | Error |
| `parser.unknown-system-parameter` | Error |
| `parser.unparenthesized-negative-shift` | Error |
| `parser.unsupported-compiler-directive` | Error |
| `parser.unsupported-named-declaration` | Error |
| `parser.unsupported-problem-declaration` | Error |
| `parser.unterminated-compiler-include-comment` | Error |
| `parser.whitespace-in-system-name` | Error |

## preproc (32)

Quelle: `preproc/preprocDiagnosticCode.ts`.

| Code | Schweregrad |
| --- | --- |
| `preproc.compiler-include-depth-exceeded` | Error |
| `preproc.compiler-include-file-not-found` | Error |
| `preproc.duplicate-compiler-else` | Error |
| `preproc.duplicate-else` | Error |
| `preproc.expected-compiler-directive-terminator` | Error |
| `preproc.expected-include-file-name` | Error |
| `preproc.expected-macro-name` | Error |
| `preproc.expected-macro-replacement-quote` | Error |
| `preproc.inactive-code` | Hint |
| `preproc.inactive-compiler-code` | Hint |
| `preproc.include-depth-exceeded` | Error |
| `preproc.include-file-not-found` | Error |
| `preproc.include-in-macro-expansion` | Error |
| `preproc.macro-expansion-depth-exceeded` | Error |
| `preproc.macro-not-defined` | Warning |
| `preproc.macro-redefined` | Warning |
| `preproc.missing-compiler-fin` | Error |
| `preproc.missing-endif` | Error |
| `preproc.recursive-compiler-include` | Error |
| `preproc.recursive-macro-expansion` | Error |
| `preproc.unexpected-compiler-directive-arguments` | Error |
| `preproc.unexpected-macro-replacement-token` | Error |
| `preproc.unexpected-undef-token` | Error |
| `preproc.unknown-directive` | Error |
| `preproc.unmatched-compiler-else` | Error |
| `preproc.unmatched-compiler-fin` | Error |
| `preproc.unmatched-else` | Error |
| `preproc.unmatched-endif` | Error |
| `preproc.unsupported-compiler-directive` | Error |
| `preproc.unterminated-include-file-name` | Error |
| `preproc.unterminated-macro-replacement` | Error |
| `preproc.unused-macro` | Warning |

## semantic (141)

Quelle: `semantic/semanticDiagnostic.ts`.

Schweregrade werden an den semantischen Erzeugungsstellen festgelegt. Die Spalte zeigt, ob der aktuelle produktive Code eine Warnung dieser Identität erzeugen kann. „Nein“ umfasst Fehler und derzeit nicht erzeugte Codes; der Katalog ist keine zusätzliche Laufzeit-Policy.

| Code | Warning möglich |
| --- | --- |
| `semantic.ambiguous-operator` | Nein |
| `semantic.assignment-to-invariant` | Nein |
| `semantic.compiler-constant-out-of-range` | Nein |
| `semantic.compiler-constant-unavailable` | Nein |
| `semantic.compiler-setting-without-module` | Nein |
| `semantic.conflicting-dation-control-options` | Nein |
| `semantic.constant-expression-not-evaluable` | Nein |
| `semantic.constant-index-out-of-bounds` | Nein |
| `semantic.data-specification-requires-global` | Nein |
| `semantic.declaration-after-procedure-or-task` | Nein |
| `semantic.duplicate-compiler-setting` | Ja |
| `semantic.duplicate-dation-control-option` | Nein |
| `semantic.duplicate-declaration` | Nein |
| `semantic.duplicate-shell-command` | Nein |
| `semantic.duplicate-shell-procedure` | Nein |
| `semantic.duplicate-type` | Nein |
| `semantic.excess-formatted-io-formats` | Ja |
| `semantic.expected-named-constant` | Nein |
| `semantic.expected-named-fixed-constant` | Nein |
| `semantic.expected-type` | Nein |
| `semantic.g-option-outside-proc-header` | Ja |
| `semantic.g-procedure-after-first-task` | Nein |
| `semantic.g-procedure-requires-global` | Nein |
| `semantic.global-declaration-outside-module` | Nein |
| `semantic.implicit-format-list-repetition` | Ja |
| `semantic.incompatible-dation-creation` | Nein |
| `semantic.incompatible-formatted-io-format` | Nein |
| `semantic.initialization-element-count` | Nein |
| `semantic.initialization-value-too-long` | Nein |
| `semantic.invalid-array-assignment` | Nein |
| `semantic.invalid-array-bound-dimension` | Nein |
| `semantic.invalid-array-index-count` | Nein |
| `semantic.invalid-array-index-type` | Nein |
| `semantic.invalid-assignment-target` | Nein |
| `semantic.invalid-assignment-value-type` | Nein |
| `semantic.invalid-basic-take-target` | Nein |
| `semantic.invalid-basic-transfer-data` | Nein |
| `semantic.invalid-basic-transfer-dation` | Nein |
| `semantic.invalid-basic-transfer-direction` | Nein |
| `semantic.invalid-binary-read-target` | Nein |
| `semantic.invalid-binary-transfer-dation` | Nein |
| `semantic.invalid-binary-transfer-direction` | Nein |
| `semantic.invalid-binary-transfer-s-format` | Nein |
| `semantic.invalid-builtin-argument-type` | Nein |
| `semantic.invalid-call-argument-type` | Nein |
| `semantic.invalid-call-arity` | Nein |
| `semantic.invalid-call-target` | Nein |
| `semantic.invalid-case-alternative-type` | Nein |
| `semantic.invalid-case-range` | Nein |
| `semantic.invalid-case-selector` | Nein |
| `semantic.invalid-clock-constant` | Nein |
| `semantic.invalid-compiler-setting-value` | Nein |
| `semantic.invalid-cont-assignment-target` | Nein |
| `semantic.invalid-dation-control-idf` | Nein |
| `semantic.invalid-dation-control-option` | Nein |
| `semantic.invalid-dation-control-target` | Nein |
| `semantic.invalid-dation-creation-source` | Nein |
| `semantic.invalid-declaration-scope` | Nein |
| `semantic.invalid-expression-operands` | Nein |
| `semantic.invalid-fixed-initialization` | Nein |
| `semantic.invalid-format-reference` | Nein |
| `semantic.invalid-format-report-variable` | Nein |
| `semantic.invalid-formatted-io-data` | Nein |
| `semantic.invalid-formatted-io-dation` | Nein |
| `semantic.invalid-formatted-io-direction` | Nein |
| `semantic.invalid-formatted-io-target` | Nein |
| `semantic.invalid-fpu-register-count` | Nein |
| `semantic.invalid-function-expression` | Nein |
| `semantic.invalid-goto-into-block` | Nein |
| `semantic.invalid-identification-argument` | Nein |
| `semantic.invalid-if-condition` | Nein |
| `semantic.invalid-initialization` | Nein |
| `semantic.invalid-interrupt-operand` | Nein |
| `semantic.invalid-invariant-synchronization-object` | Nein |
| `semantic.invalid-io-segment` | Nein |
| `semantic.invalid-name-suffix` | Nein |
| `semantic.invalid-processor-option` | Nein |
| `semantic.invalid-r-compiler-option-length` | Ja |
| `semantic.invalid-repetition-fixed-expression` | Nein |
| `semantic.invalid-return-type` | Nein |
| `semantic.invalid-sema-preset-value` | Nein |
| `semantic.invalid-semaset-value` | Nein |
| `semantic.invalid-shell-command-name` | Ja |
| `semantic.invalid-shell-procedure-signature` | Nein |
| `semantic.invalid-string-selector-index-count` | Nein |
| `semantic.invalid-string-selector-index-type` | Nein |
| `semantic.invalid-structure-selection` | Nein |
| `semantic.invalid-synchronization-operand` | Nein |
| `semantic.invalid-task-priority` | Nein |
| `semantic.invalid-tasking-interrupt` | Nein |
| `semantic.invalid-tasking-priority-type` | Nein |
| `semantic.invalid-tasking-target` | Nein |
| `semantic.invalid-tasking-time-type` | Nein |
| `semantic.invalid-while-condition` | Nein |
| `semantic.invariant-reference-result` | Nein |
| `semantic.invariant-without-initialization` | Nein |
| `semantic.line-marker-limit` | Ja |
| `semantic.local-procedure-specification-mismatch` | Nein |
| `semantic.local-synchronization-object` | Ja |
| `semantic.marker-option-without-nolstop` | Ja |
| `semantic.missing-declaration-for-specification` | Nein |
| `semantic.missing-local-procedure-definition` | Nein |
| `semantic.missing-local-task-definition` | Nein |
| `semantic.missing-modend-debug` | Nein |
| `semantic.missing-processor-setting` | Ja |
| `semantic.missing-sc-module-size` | Ja |
| `semantic.missing-shell-procedure` | Nein |
| `semantic.missing-system-declaration-for-specification` | Nein |
| `semantic.multiple-modules-in-translation-unit` | Nein |
| `semantic.mutable-reference-to-character-literal` | Nein |
| `semantic.negative-tasking-duration` | Nein |
| `semantic.nil-identification-argument` | Ja |
| `semantic.nonconstant-case-alternative` | Nein |
| `semantic.overlapping-case-alternative` | Ja |
| `semantic.possible-character-truncation` | Ja |
| `semantic.prefer-sc-module-size` | Ja |
| `semantic.protected-reference-variable-transfer` | Nein |
| `semantic.read-but-never-written` | Ja |
| `semantic.redundant-case-selection` | Ja |
| `semantic.reference-component-protection-loss` | Ja |
| `semantic.reference-target-protection-loss` | Ja |
| `semantic.reference-variable-protection-loss` | Ja |
| `semantic.reserved-module-id` | Ja |
| `semantic.sema-preset-element-count` | Nein |
| `semantic.specification-mismatch` | Nein |
| `semantic.system-specification-mismatch` | Nein |
| `semantic.time-resolution-loss` | Nein |
| `semantic.unexpected-modend-debug` | Nein |
| `semantic.unknown-compiler-mode` | Nein |
| `semantic.unknown-identifier` | Nein |
| `semantic.unknown-label` | Nein |
| `semantic.unknown-structure-component` | Nein |
| `semantic.unknown-target-processor` | Nein |
| `semantic.unknown-type` | Nein |
| `semantic.unregistered-shell-procedure` | Nein |
| `semantic.unsupported-bit-concatenation` | Nein |
| `semantic.unsupported-cont-expression` | Nein |
| `semantic.unsupported-operator-declaration` | Nein |
| `semantic.unsupported-sema-array-preset` | Nein |
| `semantic.unused-symbol` | Ja |
| `semantic.written-but-never-read` | Ja |

## lsp (4)

Quelle: `lsp/lspDiagnosticCode.ts`. Ausschließlich Publikationsfeedback, keine Compilerdiagnosen.

| Code | Schweregrad |
| --- | --- |
| `lsp.invalid-suppression-directive` | Error |
| `lsp.unknown-suppression-code` | Error |
| `lsp.missing-suppression-target` | Error |
| `lsp.unmatched-suppression-enable` | Error |

## Hinweise zur Unterdrückung

336 eindeutige Codes (9 Lexer, 150 Parser, 32 Präprozessor, 141 Semantik, 4 LSP); davon 27 mit einer produktiven Warning-Erzeugungsstelle (1 Parser, 3 Präprozessor, 23 Semantik). Diese Anzahl bezieht sich auf den Quelltextstand, nicht auf die Anzahl auftretender Diagnosen. Die konkrete Severity entscheidet; auch ein bekannter Code ist als Error, Information oder Hint nicht unterdrückbar. `semantic.time-resolution-loss` ist beispielsweise ein Error.

Nur Warning ist unterdrückbar. Die beiden Inaktivitäts-Hints sind eigenständige Codes und bleiben nicht unterdrückbar. Die gemeinsame Policy erhält die Unused-Abdunkelung im eindeutigen oder ausgewählten Kontext.
Der bestehende Code `preproc.unused-macro` bleibt unverändert; die bisherige Exportkonstante ist ein Alias auf den Enum-Wert.

RTOS-UH compiler probes, round 6

Run EX RUNTEST; collect all four .LP files, including errors.
J00: control for same-line PEARL code after conditional directives.
J01: does a closed block comment hide a line-start #FIN in inactive text?
J02: does an unterminated block comment prevent recognition of #ELSE?
J03: does an unterminated literal prevent recognition of #ELSE?
All active declarations precede MODEND; J02 and J03 intentionally contain
lexical errors in the disabled branch. Success should select Kept = 7.

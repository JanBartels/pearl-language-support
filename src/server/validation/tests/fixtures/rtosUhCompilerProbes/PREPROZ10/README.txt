RTOS-UH compiler probes, round 10: switched comments
EX RUNTEST (compile only; CO=NO). Keep all .LP files.

N00: Default FIXED and alias
N01: BIT short-word sign and widths
N02: CHAR and BIT implicit lengths
N03: Input markers plus/minus and whitespace
N04: Declaration continuation
N05: Expression continuation
N06: Formal parameter list continuation
N07: Two switches on one line
N08: Switched DEFINE
N09: Switched INCLUDE after prefix

N04-N06 are deliberately unverified continuation forms.
N08/N09 test whether other compiler directives can follow an active switch.
Read the listing markers !+, !-, !: and IFDEF condition results.
N09 requires SWITCH.INC in the same directory.

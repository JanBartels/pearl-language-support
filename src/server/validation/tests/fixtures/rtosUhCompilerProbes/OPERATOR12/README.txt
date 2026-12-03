RTOS-UH compiler probes, round 12: operator selection

Run EX RUNTEST in this directory (compile only, CO=NO).
Do not execute the probes. Collect all .LP files, including failed compilations.
Intentional negative tests may have more than one ERROR marker. Keep all
source lines and listings: the per-line outcome matters, not just error counts.
No original results yet. Each question is a hypothesis, not a language rule.
In result-witness tests Pair and BIT assignments are deliberately incompatible
with the other result type. Compare the paired order variants; do not infer
binding from successful compilation alone.

P00: Only FIXED(15) formal
  Each assignment tests one precision against FIXED(15); note exactly
  which lines fail. No competing declaration or result context.

P01: Only FIXED(31) formal
  Each assignment tests one precision against FIXED(31); note exactly
  which lines fail. No competing declaration or result context.

P02: Only FIXED(7) formal
  Each assignment tests one precision against FIXED(7); note exactly
  which lines fail. No competing declaration or result context.

P03: Only FIXED(16) formal
  Each assignment tests one precision against FIXED(16); note exactly
  which lines fail. No competing declaration or result context.

P04: Competing FIXED(7) and FIXED(15)
  Pair and BIT assignments for each width 7, 8, 15 identify the selected
  result; compare reverse declaration order. Both accepted would suggest
  result-context selection; both rejected needs further analysis.

P05: Competing FIXED(7) and FIXED(15) reversed
  Pair and BIT assignments for each width 7, 8, 15 identify the selected
  result; compare reverse declaration order. Both accepted would suggest
  result-context selection; both rejected needs further analysis.

P06: Duplicate operand signature
  Same operand types and transfer attributes, different returns. Two
  assignments distinguish first, last and result-context selection;
  compare reversed order.

P07: Duplicate operand signature reversed
  Same operand types and transfer attributes, different returns. Two
  assignments distinguish first, last and result-context selection;
  compare reversed order.

P08: Scalar alias versus direct FIXED
  Compare direct and named scalar operands with both result contexts and
  reversed declaration order. Separates declared alias preference from
  common effective type and ordering.

P09: Scalar alias versus direct FIXED reversed
  Compare direct and named scalar operands with both result contexts and
  reversed declaration order. Separates declared alias preference from
  common effective type and ordering.

P10: Structure aliases and distinct types
  Forward alias chain and reverse formal alias; separately declared
  Other is negative control. Use distinct operator names to isolate the
  two signatures.

P11: Anonymous STRUCT formal
  Tests whether anonymous formal accepts named structure or an anonymous
  object of identical layout; resolves O09 independent of width
  competition.

P12: Equal types IDENT versus VALUE
  Both results Pair. Literal cannot satisfy writable IDENT but can
  satisfy VALUE. Named mutable N is control. Order pair isolates
  candidate selection before/after transfer checks without precision
  conversion.

P13: Equal types IDENT versus VALUE reversed
  Both results Pair. Literal cannot satisfy writable IDENT but can
  satisfy VALUE. Named mutable N is control. Order pair isolates
  candidate selection before/after transfer checks without precision
  conversion.

P14: Equal types writable versus INV IDENT
  Both results Pair. INV Arg cannot satisfy writable IDENT. Mutable X
  control. Compare order pair to test whether an inapplicable first/last
  declaration blocks the other.

P15: Equal types writable versus INV IDENT reversed
  Both results Pair. INV Arg cannot satisfy writable IDENT. Mutable X
  control. Compare order pair to test whether an inapplicable first/last
  declaration blocks the other.

P16: Both IDENT and VALUE applicable
  Mutable N satisfies both; result witnesses and reversed order
  distinguish mode preference from declaration order/context.

P17: Both IDENT and VALUE applicable reversed
  Mutable N satisfies both; result witnesses and reversed order
  distinguish mode preference from declaration order/context.

P18: FLOAT precision classes
  Only FLOAT(24) formal for + and FLOAT(53) for -. Compare both
  directions independently.

P19: CHAR and BIT length classes
  Only CHAR(3) for + and BIT(8) for -. Test adjacent lengths and exact
  controls using ordinary mutable objects; no REF or IDENT on second
  operand.

P20: Dyadic REF INV result
  Isolates TEST11/O10 without a monadic declaration. No application,
  only declaration and RETURN. Compare P21 writable control.

P21: Dyadic writable REF result
  Positive control for P20: identical declaration except INV removed
  from result.

P22: Monadic plus declaration
  Isolates whether unary plus is supported independently of protected
  REF result. No application required.

P23: Other comparison aliases
  Tests the five unmeasured aliases, using symbolic declaration and both
  spellings in separate assignments. NE is already measured in O30.

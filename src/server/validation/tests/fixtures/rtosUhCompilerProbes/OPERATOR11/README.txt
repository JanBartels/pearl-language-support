RTOS-UH compiler probes, round 11: OPERATOR

Run EX RUNTEST in this directory (compile only, CO=NO).
Do not execute the probes. Collect all .LP files, including failed compilations.
No original listings are available yet. Questions below are hypotheses,
not compiler results. Distinct return types serve as selection witnesses
when the assignment itself is accepted; paired probes test context effects.

O00: Control: structure addition
  Simple applicable dyadic overload.
O01: Exact FIXED(15)
  Exact narrow candidate returns Pair; wide candidate returns BIT.
O02: Exact FIXED(31)
  Exact wide candidate returns BIT.
O03: Reverse declaration order
  Compare O01: does declaration order matter?
O04: Default integer literal
  Which precision does an unqualified literal select?
O05: Explicit wide literal
  Compare O04 with explicit precision.
O06: Only wider value candidate
  Can an actual FIXED(15) widen to FIXED(31)?
O07: Only narrower value candidate
  Can an actual FIXED(31) narrow to FIXED(15)?
O08: Competing conversions
  If both require conversion, does compiler prefer a width? Also tests FIXED(7).
O09: Incomparable two-operand ranks
  One exact declared structure type versus one exact FIXED precision.
  Also tests anonymous STRUCT formal parameters.
O10: Standard operator versus overload
  Is intrinsic scalar addition preferred, or is declaration rejected/selected?
O11: Standard operator with structure context
  Compare O10: can result context select the overload?
O12: Nominally different structures
  Are equal layouts of distinct named structures interchangeable?
O13: Alias of named structure
  Does an alias of Pair retain or introduce nominal identity?
O14: Scalar alias exact versus underlying
  Is named scalar identity preferred over underlying type?
O15: Duplicate declaration without use
  At what point are duplicate signatures diagnosed?
O16: Duplicate declaration with use
  Compare O15: duplicate versus ambiguous application.
O17: Different results same operands
  Can assignment context select by result type?
O18: Writable IDENT on mutable object
  Mutable structure actual as writable IDENT control.
O19: Writable IDENT on INV object
  Does writable IDENT reject an INV actual?
O20: Read-only IDENT temporary structure
  Two temporary operator results with INV IDENT.
O21: Writable IDENT temporary structure
  Compare O20: temporary passed to writable IDENT.
O22: Read-only IDENT temporary scalar
  Scalar operator result passed as read-only IDENT.
O23: Procedure result as IDENT operand
  Is a temporary PROC result accepted as operator IDENT?
O24: Operator result as PROC IDENT
  Does temporary exception also apply to ordinary PROC calls?
O25: REF operand by IDENT
  Typed REF operand with addressable reference variable.
O26: Forward use
  Is a declaration visible before its source position?
O27: Self-reference
  Is the operator visible within its own body? Compile only; never execute.
O28: Monadic overload
  Monadic structure operator control.
O29: Comparison spelling exact
  Exact symbolic comparison spelling.
O30: Comparison spelling alias
  Does NE resolve the /= declaration?
O31: Named dyadic operator
  Exploratory syntax: freely named infix operator and precedence.
O32: Named monadic operator
  Exploratory syntax: freely named prefix operator.
O33: IDENT versus value fallback
  Is inapplicable exact IDENT skipped for a wider VALUE candidate?
O34: Read-only versus writable candidate
  Rejected protected actual must not block other overload.
O35: FLOAT to competing FIXED candidates
  Exploratory: competing numeric value conversions from FLOAT; assignment result must not rank.

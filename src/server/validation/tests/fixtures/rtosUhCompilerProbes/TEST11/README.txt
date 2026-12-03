Round 11 - compiler only, CO=NO. Do not execute probe programs.
O00-O05 compare literal text/length and empty body versus RETURN.
O12 repeats M30 with original names. O06 is the M29 control.
O07-O11 investigate alias, signature and OPERATOR result types.
Keep all listings, including errors and aborts.

O00: Writable generic REF, 'huhu', empty body
O01: Writable generic REF, 'abc', empty body
O02: Writable generic REF, 'huhu', explicit RETURN
O03: Writable generic REF, 'abc', explicit RETURN
O04: Writable generic REF, 'abcd', explicit RETURN
O05: Writable generic REF, 'xyz', explicit RETURN
O06: Control: read-only generic REF literal
O07: TYPE alias of protected REF as procedure result
O08: SPC ENTRY with protected REF result
O09: REF PROC with protected REF result
O10: OPERATOR with protected REF result
O11: Control: TYPE alias of writable REF as procedure result
O12: Exact M30 body and names

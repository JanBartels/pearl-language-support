RTOS-UH compiler probes, round 9
EX RUNTEST (compile only; CO=NO; never execute probes).
Return all .LP files, including those with errors.
Independent questions; no assumptions about compiler acceptance.

M00: ENTRY: mutable structure REF element to writable generic IDENT
M01: ENTRY: INV structure REF element to writable generic IDENT
M02: PROC: mutable structure REF element to writable generic IDENT
M03: PROC: INV structure REF element to writable generic IDENT
M04: Direct INV reference variable to writable REF STRUCT[] IDENT
M05: Direct INV reference variable to writable REF FIXED IDENT
M06: Ordinary INV data object to writable IDENT (control)
M07: MID with FIXED(31) in all index positions
M08: INSTR with FIXED(31) in all index positions
M09: KON with FIXED(31) in all index positions
M10: INSER with FIXED(31) in all index positions
M11: CMPW with FIXED(31) in all index positions
M12: NIL to ENTRY DATION OUT ALPHIC IDENT
M13: NIL to ENTRY DATION INOUT ALPHIC IDENT
M14: NIL to ENTRY DATION IN BASIC IDENT
M15: NIL to PROC DATION IN BASIC IDENT
M16: NIL to ordinary FIXED IDENT (negative control)
M17: NIL to REF STRUCT[] IDENT (negative control)
M18: Label before PROC END
M19: Label before block END
M20: Label before IF FIN
M21: Label before IF ELSE
M22: Label before CASE FIN
M23: Duplicate FIXED values in one alternative
M24: Overlapping FIXED ranges in one alternative
M25: Duplicate FIXED values in separate alternatives
M26: Overlapping FIXED ranges in separate alternatives
M27: Overlapping CHAR ranges in one alternative
M28: Overlapping CHAR ranges in separate alternatives
M29: CHAR literal actual parameter to REF INV STRUCT[]
M30: CHAR literal actual parameter to REF STRUCT[]
M31: CHAR literal actual parameter to REF INV CHAR(3)
M32: CHAR literal actual parameter to REF CHAR(3)
M33: CHAR literal actual parameter to REF INV STRUCT[] IDENT

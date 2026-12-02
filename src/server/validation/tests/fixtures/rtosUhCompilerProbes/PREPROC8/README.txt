RTOS-UH compiler probes, round 8: INV protection and generic references

Extract into a separate directory and run EX RUNTEST.
Please collect all L*.LP files, including failed compilations.
CO=NO: compile only, no execution. All probes are separate modules.

OK/REJECT are control expectations, not measured results. OPEN means the
rule is not yet known. OK (HTTP) is based on the real HTTP server listing,
not on a run of this reduced probe. L05 and L28 reduce the observed
INIUTIL.INC idiom. L00/L01/L03/L06/L17/L18/L23 are positive controls;
L27 checks the direct INV write restriction. L28 combines two transfers
intentionally; L05 isolates the disputed first transfer. Do not infer
write safety from compiler acceptance. Record warnings separately.

L00  OK           Control: writable generic REF to writable CHAR IDENT
L01  OK           Control: read-only generic REF to INV CHAR IDENT
L02  OPEN         Writable generic REF to INV CHAR IDENT
L03  OK           Control: typed read-only REF to INV CHAR IDENT
L04  OPEN         Typed writable REF to INV CHAR IDENT
L05  OK (HTTP)    HTTP server case: generic REF to INV IDENT structure array element
L06  OK           Control: same array element with writable IDENT parameter
L07  OPEN         Typed writable REF to INV IDENT structure array element
L08  OPEN         Writable generic REF to INV value parameter (not IDENT)
L09  OPEN         Writable generic REF to globally declared INV CHAR object
L10  OPEN         Writable generic REF to globally declared INV FIXED object
L11  OPEN         Writable generic REF to INV FIXED IDENT parameter
L12  OPEN         Writable generic REF to whole INV IDENT structure
L13  OPEN         Writable generic REF from typed REF INV value
L14  OPEN         Writable generic REF from generic REF INV value
L15  OPEN         Writable typed REF from typed REF INV value
L16  OPEN         Writable typed REF from generic REF INV value
L17  OK           Control: typed read-only REF from generic REF INV value
L18  OK           Control: generic REF from INV pointer variable with writable target
L19  OPEN         RETURN writable generic REF to INV CHAR IDENT
L20  OPEN         RETURN writable generic REF to INV IDENT structure element
L21  OPEN         RETURN writable generic REF from typed REF INV value
L22  OPEN         RETURN writable typed REF to INV CHAR IDENT
L23  OK           Control: RETURN read-only generic REF to INV CHAR IDENT
L24  OPEN         Pass INV CHAR IDENT as writable generic REF by value
L25  OPEN         Pass INV CHAR IDENT as writable typed REF by value
L26  OPEN         Pass typed REF INV variable as writable generic REF IDENT
L27  REJECT       Control: direct value assignment to INV IDENT must be protected
L28  OK (HTTP)    HTTP idiom: obtain generic REF and retype to REF LCHAR

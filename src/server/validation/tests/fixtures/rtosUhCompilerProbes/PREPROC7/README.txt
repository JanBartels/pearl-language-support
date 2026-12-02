RTOS-UH compiler probes, round 7: references to literals

Extract into a separate directory and run EX RUNTEST.
Please return all K*.LP listings, including unsuccessful compilations.
No code is generated or executed (CO=NO). P=MPC604 as in round 6.
Each probe is an independent translation unit; the disputed construct is
isolated from other disputed constructs. All declarations precede PROC.

OK/REJECT below are provisional expectations, not measured results.
OPEN denotes a question, not a required outcome.
Record warnings separately from errors. Compiler acceptance does not
establish that writing through a reference to literal storage is safe.
If a control fails, interpret related probes only after inspecting its LP.
K08 controls CAT syntax so K09 and K18 can be interpreted independently.
K12 and K13 control REF INV result type syntax without literal transfers.
The global object in the controls avoids any local lifetime question.

K00  OK               Control: generic read-only reference to a global object
K01  OK               Control: typed read-only reference to a global object
K02  OK               Generic read-only reference to a character literal (FILEERR case)
K03  REJECT           Generic writable reference to a character literal
K04  OPEN             Typed read-only reference to a matching character literal
K05  REJECT           Typed writable reference to a matching character literal
K06  REJECT           Typed read-only FIXED reference to a numeric literal
K07  REJECT           Generic read-only reference to a numeric literal
K08  OK               Control: CAT in an ordinary character value assignment
K09  REJECT           Generic read-only reference to a concatenation expression
K10  OPEN             Generic read-only reference to a named INV character object
K11  OPEN             Typed read-only reference with nonmatching literal length
K12  OK               Control: generic read-only REF return of a global object
K13  OK               Control: typed read-only REF return of a global object
K14  OK (hypothesis)  Generic read-only REF return of a character literal
K15  REJECT           Generic writable REF return of a character literal
K16  OPEN             Typed read-only REF return of a matching character literal
K17  REJECT           Typed writable REF return of a matching character literal
K18  REJECT           Generic read-only REF return of a concatenation expression
K19  REJECT           Typed read-only FIXED REF return of a numeric literal

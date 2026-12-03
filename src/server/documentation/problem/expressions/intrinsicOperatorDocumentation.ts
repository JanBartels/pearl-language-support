// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { inlineCode } from '../../markdownUtils';

// Language descriptions only. Binding and operand/result types are supplied
// by the compiler; this table does not participate in operator resolution.
const monadic: Readonly<Record<string, string>> = {
    '+': 'Unary plus.', '-': 'Negates a value.',
    ABS: 'Absolute value.', SIGN: 'Sign of a value.',
    NOT: 'Bitwise complement.', CONT: 'Denotes the object addressed by a reference.',
    TOFIXED: 'Converts a value to FIXED.', TOFLOAT: 'Converts a value to FLOAT.',
    TOBIT: 'Converts a value to BIT.', TOCHAR: 'Converts a value to CHAR.',
    ENTIER: 'Rounds down to an integer.', ROUND: 'Rounds to an integer.',
    LWB: 'Lower array bound.', UPB: 'Upper bound.'
};
const dyadic: Readonly<Record<string, string>> = {
    '+': 'Addition.', '-': 'Subtraction.', '*': 'Multiplication.',
    '/': 'Division.', '//': 'Integer division.', REM: 'Remainder.', '**': 'Exponentiation.',
    EQ: 'Tests equality of values.', '==': 'Tests equality of values.',
    NE: 'Tests inequality of values.', '/=': 'Tests inequality of values.',
    LT: 'Less-than comparison.', '<': 'Less-than comparison.',
    LE: 'Less-than-or-equal comparison.', '<=': 'Less-than-or-equal comparison.',
    GT: 'Greater-than comparison.', '>': 'Greater-than comparison.',
    GE: 'Greater-than-or-equal comparison.', '>=': 'Greater-than-or-equal comparison.',
    IS: 'Tests whether operands designate the same object.',
    ISNT: 'Tests whether operands designate different objects.',
    FIT: 'Changes the precision of the left numeric operand to that of the right operand.',
    LWB: 'Lower array bound for the specified dimension.',
    UPB: 'Upper array bound for the specified dimension.',
    AND: 'Bitwise AND.', OR: 'Bitwise OR.', EXOR: 'Bitwise exclusive OR.',
    SHIFT: 'Logical bit shift.', '<>': 'Logical bit shift.', CSHIFT: 'Cyclic bit shift.',
    CAT: 'Concatenates character strings.', '><': 'Concatenates character strings.'
};

export function intrinsicOperatorDocumentation(operator: string, arity: 'monadic' | 'dyadic'): string {
    const descriptions = arity === 'monadic' ? monadic : dyadic;
    const description = Object.hasOwn(descriptions, operator) ? descriptions[operator] : undefined;
    const heading = arity === 'monadic' ? 'Monadic operator' : 'Dyadic operator';
    return `# ${heading} ${inlineCode(operator)}` + (description ? `\n\n${description}` : '');
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

const help: Readonly<Record<string,string>> = {
    GET: 'Reads individual data objects from an ALPHIC DATION according to the format list. RTOS-UH permits individual array elements, but not whole arrays or array slices.',
    PUT: 'Writes individual data objects to an ALPHIC DATION according to the format list. RTOS-UH permits individual array elements, but not whole arrays or array slices.',
    CONVERT: 'Converts individual data objects between PEARL objects and a character string. TO writes the string; FROM reads it. RTOS-UH does not permit whole arrays or array slices.',
    FROM: 'Specifies the formatted input source: a DATION for GET or a character string expression for CONVERT.',
    TO: 'Specifies the formatted output destination: a DATION for PUT or a writable character string variable for CONVERT.',
    BY: 'Introduces the format list, which controls the order of data transfers.',
    FORMAT: 'Declares a reusable format list referenced using `R(Name)`.',
    F: 'FIXED or FLOAT conversion: `F(Width[,Decimals[,Scale]])`.',
    E: 'FIXED or FLOAT conversion with exponent: `E(Width[,Decimals[,Significance]])`.',
    A: 'Character string format: `A[(Length)]`. If Length is omitted, the string length is used.',
    B: 'Binary BIT format: `B[(Length)]`.',
    B1: 'Binary BIT format: `B1[(Length)]`, equivalent to B.',
    B3: 'Octal BIT format: `B3[(Length)]`.',
    B4: 'Hexadecimal BIT format: `B4[(Length)]`.',
    T: 'CLOCK format: `T(Width[,Decimals])`.',
    D: 'DURATION format: `D(Width[,Decimals])`.',
    LIST: 'Type-dependent default format. Processes one data object.',
    R: 'Inserts the format list identified by `R(Name)`.',
    RST: '`RST(Error)` sets the destination for subsequent conversion errors. Requires a writable FIXED variable.',
    X: '`X[(Count)]` skips characters on input or writes spaces on output, without consuming a data object.',
    SKIP: '`SKIP[(Count)]` advances to the next line or skips an input line, without consuming a data object.',
    PAGE: '`PAGE[(Count)]` advances to a new page without consuming a data object.',
    S: '`S(Position)` provides position or length information in CONVERT using a FIXED variable.'
};

/** Shared text only; AST-specific lookup remains in each node's provider. */
export function formattedIoHelp(keyword: string): string | undefined {
    const description = help[keyword];
    return description ? `# ${keyword}\n\n${description}` : undefined;
}

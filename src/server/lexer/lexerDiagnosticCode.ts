// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

/** Stable diagnostic identities; independent of message text and recovery. */
export enum LexerDiagnosticCode {
    CompilerDirectiveInSwitchedComment = 'lexer.compiler-directive-in-switched-comment',
    ExpectedExponentDigits = 'lexer.expected-exponent-digits',
    ExpectedHexLiteral = 'lexer.expected-hex-literal',
    InvalidHexDigitSequence = 'lexer.invalid-hex-digit-sequence',
    InvalidHexLiteral = 'lexer.invalid-hex-literal',
    InvalidNumericLiteral = 'lexer.invalid-numeric-literal',
    UnexpectedCharacter = 'lexer.unexpected-character',
    UnterminatedBlockComment = 'lexer.unterminated-block-comment',
    UnterminatedStringLiteral = 'lexer.unterminated-string-literal',
}

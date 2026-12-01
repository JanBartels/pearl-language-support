// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { Location } from '../core';
import { CompilerOption } from './compilerOption';

export enum TokenKind {

  /** Ende der Eingabe */
  EOF,

  /** Zeilenende (\n oder \r\n) */
  Newline,

  /** Kommentar bis zum Zeilenende oder Blockkommentar */
  Comment,

  /** Bezeichner (Schlüsselwörter werden zunächst ebenfalls als Identifier erkannt) */
  Identifier,

  /** Ganzzahliges numerisches Literal */
  IntegerLiteral,

  /** Gleitkomma-Literal */
  FloatingPointLiteral,

  /** Zeichenkettenliteral */
  StringLiteral,

  /** Bitliteral ('...'B, '...'B1 bis '...'B4) */
  BitLiteral,

  /** Hex Literal für SYSTEM-Teil mit $ als Präfix */
  HexLiteral,

  /** Folge von Hex Digits (kein PEARL-Literal!) */  
  HexDigitSequence,

  /** Operator oder Trennzeichen */
  Operator,

  /**
   * Externe Präprozessordirektive (#define, #ifdef, ...).
   * Lexikalische Form: '#' gefolgt von Kleinbuchstaben.
   */
  PreprocessorDirective,

  /** Trennzeichen für Präprozessor */
  PreprocessorOperator,

  /** Opaque replacement text inside a double-quoted #define. */
  PreprocessorText,

  /**
   * Ungültige Direktive nach '#', z. B. gemischte Groß-/Kleinschreibung
   * (#Define) oder eine andere ungültige Schreibweise.
   */
  InvalidDirective,

  /**
   * Compilerinterne Direktive (#DEFINE, #IF, ...).
   * Lexikalische Form: '#' gefolgt von Großbuchstaben.
   * Die Erkennung ist unabhängig von der Unterstützung der Direktive.
   */
  CompilerDirective,

  /** Opaque argument text of a structural directive in an inactive branch.
   * Never interpreted as ordinary PEARL syntax. */
  InactiveDirectiveText,

  /** Complete remainder of a compiler INCLUDE line, including its line ending. */
  CompilerIncludeLine,

  /** Compiler-only !:Name prefix. Its line tail is not lexed before dispatch. */
  SwitchedCommentPrefix
}

export interface Token {

  /** Lexikalischer Typ */
  readonly kind: TokenKind;

  /** Wo steht dieses Token im Ursprungsdokument? */
  readonly location: Location;

  /**
   * Lexical ambiguity: an identifier consisting only of hex digits (A-F, 0-9)
   * can also be used as an unprefixed hexadecimal address in a grammar
   * position which explicitly expects one, e.g. BU(FF0F0006,8).
   * It remains an Identifier everywhere else.
   */
  readonly hexDigitIdentifier?: boolean;
}

export enum CommentKind {
    Line,
    Block
}

export interface CommentToken extends Token {
    readonly commentKind: CommentKind;

    compilerOption(): CompilerOption | undefined;
}

export function isCommentToken(token: Token): token is CommentToken {
    return token.kind === TokenKind.Comment;
}

/** PEARL90 replacement symbols have the same syntactic meaning as brackets.
 * The token text and its location always retain the original spelling. */
export function canonicalOperator(text: string): string {
    switch (text) {
        case '(/': return '[';
        case '/)': return ']';
        default: return text;
    }
}

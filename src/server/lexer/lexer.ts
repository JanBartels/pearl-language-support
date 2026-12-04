// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { LexerDiagnosticCode } from './lexerDiagnosticCode';
import {
    Token,
    TokenKind,
    CommentToken,
    CommentKind,
    createToken,
    createCommentToken
} from './';

import { Span } from '../core/span';
import { Location } from '../core/location';

import { Source } from "../source/source";

import { ProblemCollection } from '../core/problemCollection';

import { Logger } from '../utility/logging/logger';

const DUMP_TOKENS = false;

class CharStream {

  private pos = 0;

  constructor(private readonly source: Source) {
  }

  getSource(): Source {
    return this.source;
  }

  getText(span?: Span): string {
    return this.source.getText(span);
  }

  get uri(): string {
    return this.source.uri;
  }

  get offset(): number {
    return this.pos;
  }

  eof(): boolean {
    return this.pos >= this.source.length;
  }

  peek(offset = 0): number {
    const index = this.pos + offset;
    if (index >= this.source.length) return -1;
    return this.source.text.charCodeAt(index);
  }

  next(): number {
    if (this.pos >= this.source.length) return -1;
    return this.source.text.charCodeAt(this.pos++);
  }

  advance(count = 1): void {
    this.pos = Math.min(this.pos + count, this.source.length);
  }

  mark(): number {
    return this.pos;
  }

  reset(position: number): void {
    this.pos = position;
  }
}

export class Lexer {

  private readonly stream: CharStream;

  // Only the lexer knows the lexical boundaries of a #define replacement.
  // Its double-quoted text is opaque until the preprocessor expands it.
  private inDefineDirective = false;
  private inDefineReplacement = false;
  // File-name fragments following #include are not PEARL numeric literals.
  private inIncludeDirective = false;
  private inactiveDirectiveArguments = false;
  private inCompilerIncludeDirective = false;
  private pendingSwitchedComment = false;
  private enabledSwitchedCommentEnd = -1;
  private readonly skippedConditionalLocations: Location[] = [];

  /** Actual skipped compiler text, excluding structural directive frames. */
  get inactiveConditionalLocations(): readonly Location[] {
    return this.skippedConditionalLocations;
  }

  constructor(
    source: Source,
    private readonly problems: ProblemCollection,
    private readonly logger: Logger,
    private readonly phase: 'external' | 'compiler' = 'external'
  ) {
    this.stream = new CharStream(source);
  }

  // Achtung: Reihenfolge wichtig: Nach Länge sortieren!
  private static readonly OPERATORS = [
    // DATION-Richtung im SYSTEM-Teil
    "<->",
    "<-",
    "->",

    // Operatoren und sonstige Sonderzeichen
    "//",
    "**",
    ":=",
    "==",
    "/=",
    "\\=",
    "<=",
    ">=",
    "<>",
    "><",
    "(/",
    "/)",

    "[",
    "]",
    "{",
    "}",
    "(",
    ")",
    ",",
    ".",
    ";",
    ":",
    "+",
    "-",
    "*",
    "/",
    "=",
    "<",
    ">"
  ] as const;

  tokenize(): Token[] {
    const tokens: Token[] = [];

    while (true) {
      const token = this.nextToken();
      if (!token) {
        throw new Error(
          `nextToken() returned undefined at offset ${this.stream.offset}`
        );
      }      
      tokens.push(token);

      if (token.kind === TokenKind.EOF) {
        break;
      }
    }

    if (DUMP_TOKENS) {

      this.logger.debug?.(`Lexer produced ${tokens.length} tokens`);

      for (let i = 0; i < Math.min(tokens.length, 20); i++) {

        const token = tokens[i]!;
        const text = this.tokenText(token);

        this.logger.debug?.(`Lexer [${i}] ${TokenKind[token.kind]} "${text}" @${token.location.span.start}`);
      }
    }

    return tokens;
  }

  private tokenText(token: Token): string {
    return this.stream.getText(token.location.span);
  }

  /** Read one lexical element; no lookahead or semantic processing. */
  nextToken(): Token {

    // Without an explicit activation, consume the rest of this physical line
    // as opaque comment text. This also supplies safe grammar recovery.
    if (this.pendingSwitchedComment) {
      this.pendingSwitchedComment = false;
      while (!this.stream.eof() && this.stream.peek() !== 10 && this.stream.peek() !== 13) {
        this.stream.next();
      }
    }

    // A compiler INCLUDE owns the entire remaining physical line. Reading
    // this non-empty token (including CRLF) must not publish the following EOF.
    if (this.phase === 'compiler' && this.inCompilerIncludeDirective) {
      this.inCompilerIncludeDirective = false;
      if (!this.stream.eof()) return this.lexCompilerIncludeLine();
    }

    const ch = this.stream.peek();

    if (ch === -1) {
      return this.createZeroLengthToken(TokenKind.EOF);
    }

    // A #define replacement is one raw lexical region, not PEARL code.
    // In particular, unmatched apostrophes in a replacement must not swallow
    // the closing double quote or subsequent preprocessor directives.
    if (ch === 10 /* \n */ || ch === 13 /* \r */) {
      this.inDefineDirective = false;
      this.inDefineReplacement = false;
      this.inIncludeDirective = false;
      this.inCompilerIncludeDirective = false;
      return this.lexNewline();
    }

    if (this.inDefineReplacement) {
      if (ch === 34 /* " */) {
        this.inDefineReplacement = false;
        return this.lexOperator();
      }
      return this.lexDefineReplacementText();
    }

    if (this.inDefineDirective && ch === 34 /* " */) {
      this.inDefineDirective = false;
      this.inDefineReplacement = true;
      return this.lexOperator();
    }

    // Whitespace (space + tab)
    if (isWhitespace(ch) || ch === 4 /* EOT / Ctrl-D */) {
      this.skipWhitespace();
      return this.nextToken();
    }

    // Comment starting with !
    if (ch === 33 /* ! */) {
      if (this.phase === 'compiler' && this.stream.peek(1) === 58 /* : */
          && isIdentifierStart(this.stream.peek(2))) {
        const start = this.stream.mark();
        this.stream.advance(2);
        while (isIdentifierPart(this.stream.peek())) this.stream.next();
        this.pendingSwitchedComment = true;
        return this.createTokenFromSpan(TokenKind.SwitchedCommentPrefix, start);
      }
      return this.lexLineComment();
    }

    if (ch === 47 /* / */ && this.stream.peek(1) === 42 /* * */) {
      const comment = this.lexBlockComment();
      // A multiline comment can consume the newline that normally resets the
      // external path-fragment mode. Do not leak it into following PEARL code.
      if (this.inCompilerIncludeDirective && /[\r\n]/.test(this.tokenText(comment))) {
        this.inCompilerIncludeDirective = false;
      }
      return comment;
    }

    // External preprocessor or internal compiler directive
    if (ch === 35 /* # */) {
      if (this.phase === 'compiler' && this.stream.offset < this.enabledSwitchedCommentEnd) {
        const start = this.stream.mark();
        // N08/N09: directives cannot be activated by !:Name. Recover
        // through the physical line, without entering directive modes.
        while (!this.stream.eof() && this.stream.peek() !== 10 && this.stream.peek() !== 13) {
          this.stream.next();
        }
        this.problems.error(this.location(start), 'Compiler directives are not permitted in the active text of a switched comment.', { code: LexerDiagnosticCode.CompilerDirectiveInSwitchedComment });
        return this.nextToken();
      }
      return this.lexPreprocessorDirective();
    }

    // Identifier
    if (isIdentifierStart(ch)) {
      return this.lexIdentifier();
    }

    // In the external phase keep identifiers available for macro expansion,
    // but do not validate operating-system path punctuation as PEARL syntax.
    if (this.inCompilerIncludeDirective) {
      if (isDigit(ch)) return this.lexIncludeNumericPathFragment();
      const start = this.stream.mark();
      this.stream.next();
      return this.createTokenFromSpan(TokenKind.PreprocessorText, start);
    }

    // Digits in an #include path belong to a file-name fragment. The
    // preprocessor will concatenate these fragments and expand identifiers.
    // Never validate such fragments as PEARL numeric literals.
    if (this.inIncludeDirective &&
        (isDigit(ch) || (ch === 46 /* . */ && isDigit(this.stream.peek(1))))) {
      return this.lexIncludeNumericPathFragment();
    }

    // Number
    if (isDigit(ch) ||
        (ch === 46 /* . */ && isDigit(this.stream.peek(1)))) {
        return this.lexNumber();
    }

    // String / Bit literal
    if (ch === 39 /* ' */) {
      return this.lexStringOrBitLiteral();
    }

    // Hex literal ($...)
    if (ch === 36 /* $ */) {
        return this.lexHexLiteral();
    }

    // Fallback: operator / punctuation
    return this.lexOperator();
  }

  /** Release only the current prefix, without reading any following token. */
  enableSwitchedComment(): void {
    if (!this.pendingSwitchedComment) throw new Error('No pending switched comment.');
    this.pendingSwitchedComment = false;
    const text = this.stream.getSource().text;
    let end = this.stream.offset;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
    this.enabledSwitchedCommentEnd = end;
  }

  /** Scan the inactive compiler source without lexing ordinary PEARL.
   * Structural directives start on a physical line (optional indentation).
   * Their arguments are opaque; only a same-line terminator is significant.
   * No branch evaluation or diagnostic emission happens here.
   */
  nextInactiveToken(): Token {
    if (this.inactiveDirectiveArguments) return this.lexInactiveDirectiveArgument();
    this.pendingSwitchedComment = false;
    this.enabledSwitchedCommentEnd = -1;

    // No external lexical mode may survive an inactive compiler region.
    this.inDefineDirective = false;
    this.inDefineReplacement = false;
    this.inIncludeDirective = false;
    this.inCompilerIncludeDirective = false;
    const text = this.stream.getSource().text;
    const skippedStart = this.stream.offset;
    while (!this.stream.eof()) {
      const start = this.stream.offset;
      if (this.stream.peek() === 35 /* # */ && this.atDirectiveLineStart(text, start)) {
        const match = /^#(?:IFUDEF|IFDEF|IF|ELSE|FIN)(?![A-Za-z0-9_])/.exec(text.slice(start, start + 9));
        if (match) {
          this.recordInactiveConditionalLocation(skippedStart);
          this.stream.advance(match[0].length);
          this.inactiveDirectiveArguments = true;
          return this.createTokenFromSpan(TokenKind.CompilerDirective, start);
        }
      }
      this.stream.advance();
    }
    this.recordInactiveConditionalLocation(skippedStart);
    return this.createZeroLengthToken(TokenKind.EOF);
  }

  private recordInactiveConditionalLocation(start: number): void {
    if (start < this.stream.offset) {
      this.skippedConditionalLocations.push(this.location(start));
    }
  }

  private atDirectiveLineStart(text: string, offset: number): boolean {
    for (let i = offset - 1; i >= 0; i--) {
      const ch = text.charCodeAt(i);
      if (ch === 10 || ch === 13) return true;
      if (!isWhitespace(ch)) return false;
    }
    return true;
  }

  private lexInactiveDirectiveArgument(): Token {
    this.skipWhitespace();
    const start = this.stream.offset;
    const ch = this.stream.peek();
    if (ch === -1 || ch === 10 || ch === 13 || ch === 59 /* ; */) {
      this.inactiveDirectiveArguments = false;
      if (ch === -1) return this.createZeroLengthToken(TokenKind.EOF);
      if (ch === 10 || ch === 13) return this.lexNewline();
      this.stream.advance();
      return this.createTokenFromSpan(TokenKind.Operator, start);
    }
    if (ch === 33 /* ! */) return this.lexLineComment();

    // Keep a same-line block comment atomic, but never let a malformed
    // comment swallow the next structural directive on a later line.
    if (ch === 47 && this.stream.peek(1) === 42) {
      const text = this.stream.getSource().text;
      let i = start + 2;
      while (i < text.length && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) {
        if (text.startsWith('*/', i)) {
          this.stream.advance(i + 2 - start);
          return this.createCommentTokenFromSpan(CommentKind.Block, start);
        }
        i++;
      }
    }

    // Preserve malformed argument text for structural diagnostics without
    // reporting lexical errors or interpreting it as a constant expression.
    let quoted = false;
    while (!this.stream.eof()) {
      const c = this.stream.peek();
      if (c === 10 || c === 13 || (!quoted && (c === 59 || c === 33))) break;
      if (!quoted && c === 47 && this.stream.peek(1) === 42 && this.stream.offset !== start) break;
      if (c === 39) quoted = !quoted;
      this.stream.advance();
    }
    return this.createTokenFromSpan(TokenKind.InactiveDirectiveText, start);
  }

  // -----------------------------
  // Lexing helpers
  // -----------------------------

  private lexCompilerIncludeLine(): Token {
    const start = this.stream.mark();
    while (!this.stream.eof() && this.stream.peek() !== 10 && this.stream.peek() !== 13) {
      this.stream.next();
    }
    if (this.stream.peek() === 13) this.stream.next();
    if (this.stream.peek() === 10) this.stream.next();
    return this.createTokenFromSpan(TokenKind.CompilerIncludeLine, start);
  }

  private lexNewline(): Token {

    const start = this.stream.mark();
    const ch = this.stream.next();

    if (ch === 13 /* \r */ && this.stream.peek() === 10 /* \n */) {
      this.stream.next();
    }

    return this.createTokenFromSpan(TokenKind.Newline, start);
  }

  private skipWhitespace(): void {

    while (isWhitespace(this.stream.peek()) || this.stream.peek() === 4 /* EOT */) {
      this.stream.next();
    }
  }

  private lexLineComment(): Token {

    const start = this.stream.mark();

    this.stream.next(); // consume !

    while (true) {
      const ch = this.stream.peek();
      if (ch === -1 || ch === 10 || ch === 13) {
        break;
      }
      this.stream.next();
    }

    return this.createCommentTokenFromSpan( CommentKind.Line, start );
  }

  private lexBlockComment(): Token {

    const start = this.stream.mark();

    this.stream.next(); // /
    this.stream.next(); // *

    let terminated = false;

    while (true) {

      const ch = this.stream.peek();

      if (ch === -1) {
        break;              // TODO: unterminated comment
      }

      if (ch === 42 /* * */) {

        this.stream.next();

        if (this.stream.peek() === 47 /* / */) {
          this.stream.next();
          terminated = true;
          break;
        }

        continue;
      }

      this.stream.next();
    }

    if (!terminated) {
      this.problems.error(this.location(start),"Unterminated block comment.", { code: LexerDiagnosticCode.UnterminatedBlockComment });
    }

    return this.createCommentTokenFromSpan( CommentKind.Block, start );
  }

  private lexIdentifier(): Token {

    const start = this.stream.mark();
    let hexDigitIdentifier = isHexDigit(this.stream.peek());

    this.stream.next();

    while (isIdentifierPart(this.stream.peek())) {
      if (!isHexDigit(this.stream.peek())) {
        hexDigitIdentifier = false;
      }
      this.stream.next();
    }

    // A-F-leading hex addresses are indistinguishable from identifiers
    // without the surrounding grammar. Keep Identifier as the token kind;
    // preserve only the lexically determined alternative for the parser.
    return this.createTokenFromSpan(TokenKind.Identifier, start, hexDigitIdentifier);
  }

  /** Opaque digit-led path fragment, preserving adjacent macro identifiers. */
  private lexIncludeNumericPathFragment(): Token {
    const start = this.stream.mark();
    if (this.stream.peek() === 46 /* . */) this.stream.next();
    while (isIdentifierPart(this.stream.peek())) this.stream.next();
    return this.createTokenFromSpan(TokenKind.PreprocessorText, start);
  }

  private lexNumber(): Token {

    const start = this.stream.mark();

    let hasDigitsBeforeDot = false;
    let hasDot = false;
    let hasDigitsAfterDot = false;
    let hasExponent = false;

    // ------------------------------------------------------------
    // Ganzzahlteil
    // ------------------------------------------------------------

    while (isDigit(this.stream.peek())) {
        hasDigitsBeforeDot = true;
        this.stream.next();
    }

    // ------------------------------------------------------------
    // Nachkommateil
    // ------------------------------------------------------------

    if (this.stream.peek() === 46 /* . */) {

        hasDot = true;
        this.stream.next();

        while (isDigit(this.stream.peek())) {
            hasDigitsAfterDot = true;
            this.stream.next();
        }
    }

    // ------------------------------------------------------------
    // Exponent
    // ------------------------------------------------------------

    // Distinguish scientific notation (2E10) from a complete hex sequence
    // (2E10A or 2E). The latter is a single HexDigitSequence token.
    let exponentIsHexSuffix = false;
    if (!hasDot && this.stream.peek() === 69 /* E */) {
        let look = 1;
        if (this.stream.peek(look) !== 43 /* + */
            && this.stream.peek(look) !== 45 /* - */) {
            let trailingHexLetter = false;
            while (isHexDigit(this.stream.peek(look))) {
                const hex = this.stream.peek(look);
                if (hex >= 65 && hex <= 70) trailingHexLetter = true;
                look++;
            }
            exponentIsHexSuffix = look === 1 || trailingHexLetter;
        }
    }

    if (this.stream.peek() === 69 /* E */ && !exponentIsHexSuffix) {

        hasExponent = true;

        const exponentStart = this.stream.mark();

        this.stream.next();

        if (this.stream.peek() === 43 /* + */ ||
            this.stream.peek() === 45 /* - */) {

            this.stream.next();
        }

        if (!isDigit(this.stream.peek())) {

            this.problems.error(
                this.location(exponentStart),
                "Expected exponent digits.",
                { code: LexerDiagnosticCode.ExpectedExponentDigits }
            );

        } else {

            while (isDigit(this.stream.peek())) {
                this.stream.next();
            }
        }
    }

    // ------------------------------------------------------------
    // Mindestens vor oder nach dem Punkt müssen Ziffern stehen.
    // ------------------------------------------------------------

    if (!hasDigitsBeforeDot && !hasDigitsAfterDot) {

        this.problems.error(
            this.location(start),
            "Invalid numeric literal.",
            { code: LexerDiagnosticCode.InvalidNumericLiteral }
        );
    }

    // ------------------------------------------------------------
    // HexDigitSequence?
    // Nur möglich, wenn kein '.' und kein Exponent vorkam.
    // ------------------------------------------------------------

    if (!hasDot && !hasExponent) {

        let containsHexLetter = false;

        while (true) {

            const ch = this.stream.peek();

            if (isHexDigit(ch)) {
                if (ch >= 65 /* A */ && ch <= 70 /* F */) {
                    containsHexLetter = true;
                }
                this.stream.next();
                continue;
            }

            break;
        }

        if (containsHexLetter) {

            if (isIdentifierStart(this.stream.peek())) {

                this.problems.error(
                    this.location(start),
                    "Invalid hexadecimal digit sequence.",
                    { code: LexerDiagnosticCode.InvalidHexDigitSequence }
                );

                while (isIdentifierPart(this.stream.peek())) {
                    this.stream.next();
                }
            }

            return this.createTokenFromSpan(
                TokenKind.HexDigitSequence,
                start
            );
        }
    }

    // ------------------------------------------------------------
    // Ungültiges numerisches Literal?
    // ------------------------------------------------------------

    if (isIdentifierStart(this.stream.peek())) {

        this.problems.error(
            this.location(start),
            "Invalid numeric literal.",
            { code: LexerDiagnosticCode.InvalidNumericLiteral }
        );

        while (isIdentifierPart(this.stream.peek())) {
            this.stream.next();
        }
    }

    return this.createTokenFromSpan(
        hasDot || hasExponent
            ? TokenKind.FloatingPointLiteral
            : TokenKind.IntegerLiteral,
        start
    );
  }

  private lexHexLiteral(): Token {

      const start = this.stream.mark();

      this.stream.next(); // consume '$'

      let hasDigits = false;

      while (true) {

          const ch = this.stream.peek();

          if (isHexDigit(ch)) {
              hasDigits = true;
              this.stream.next();
              continue;
          }

          break;
      }

      if (!hasDigits) {
          this.problems.error(
              this.location(start),
              "Expected a hexadecimal literal.",
              { code: LexerDiagnosticCode.ExpectedHexLiteral }
          );
      }

      if (isIdentifierStart(this.stream.peek()) ||
          isDigit(this.stream.peek())) {

          this.problems.error(
              this.location(start),
              "Invalid hexadecimal literal.",
              { code: LexerDiagnosticCode.InvalidHexLiteral }
          );

          this.consumeMalformedIdentifierSuffix();
      }

      return this.createTokenFromSpan(
          TokenKind.HexLiteral,
          start
      );
  }

  private lexStringOrBitLiteral(): Token {

      const start = this.stream.mark();

      this.stream.next(); // opening '

      let terminated = false;

      while (true) {

          const ch = this.stream.peek();

          if (ch === -1) {
              break; // unterminated string (EOF)
          }

          if (ch === 10 || ch === 13) {
            break; // unterminated string (end of line)
          }

          if (ch === 39 /* ' */) {

              this.stream.next(); // consume '

              const next = this.stream.peek();

              // Escaped apostrophe: ''
              if (next === 39 /* ' */) {
                  this.stream.next();      // consume second '
                  continue;
              }

              // Control sequence: '\
              if (next === 92 /* \ */) {

                  this.stream.next();      // consume opening '\

                  // Scan until closing \'
                  while (true) {

                      const c = this.stream.peek();

                      if (c === -1) {
                          break;          // unterminated control sequence
                      }

                      this.stream.next();

                      if (c === 92 /* \ */ &&
                          this.stream.peek() === 39 /* ' */) {

                          this.stream.next(); // consume closing '
                          break;
                      }
                  }

                  continue;
              }

              // Normal end of string
              terminated = true;
              break;
          }

          this.stream.next();
      }

      if (!terminated) {
        this.problems.error(this.location(start), "Unterminated string literal.", { code: LexerDiagnosticCode.UnterminatedStringLiteral });
      }

      const afterQuote = this.stream.peek();

      // Bit literal suffix: B or B1–B4 (no whitespace allowed)
      if (afterQuote === 66 /* B */) {

          this.stream.next(); // consume B

          const next = this.stream.peek();

          if (next >= 49 && next <= 52) {
              this.stream.next();
          }

          return this.createTokenFromSpan(TokenKind.BitLiteral, start);
      }

      return this.createTokenFromSpan(TokenKind.StringLiteral, start);
  }

  /** Return opaque #define replacement text until a quote or line ending. */
  private lexDefineReplacementText(): Token {
    const start = this.stream.mark();
    while (true) {
      const ch = this.stream.peek();
      if (ch === -1 || ch === 34 /* " */ || ch === 10 || ch === 13) {
        break;
      }
      this.stream.next();
    }
    return this.createTokenFromSpan(TokenKind.PreprocessorText, start);
  }

  private lexPreprocessorDirective(): Token {

    const start = this.stream.mark();

    this.stream.next(); // '#'

    const first = this.stream.peek();

    if (!isLetter(first)) {
      return this.createTokenFromSpan(
        TokenKind.InvalidDirective,
        start
      );
    }

    const upper = isUppercase(first);
    this.stream.next();

    while (true) {

      const ch = this.stream.peek();

      if (upper) {
        if (!isUppercase(ch)) {
          break;
        }
      } else {
        if (!isLowercase(ch)) {
          break;
        }
      }

      this.stream.next();
    }

    // Gemischte Groß-/Kleinschreibung?
    if (isLetter(this.stream.peek())) {

      while (isLetter(this.stream.peek())) {
        this.stream.next();
      }

      return this.createTokenFromSpan(
        TokenKind.InvalidDirective,
        start
      );
    }

    const directive = this.stream.getText({ start, end: this.stream.offset });
    this.inCompilerIncludeDirective = directive === '#INCLUDE';
    if (directive === '#define') {
      this.inDefineDirective = true;
    } else if (directive === '#include') {
      this.inIncludeDirective = true;
    }
    return this.createTokenFromSpan(
      upper ? TokenKind.CompilerDirective : TokenKind.PreprocessorDirective,
      start
    );
  }

  private lexOperator(): Token {

      const start = this.stream.mark();

      // Präprozessor-" gesondert behandeln
      if (this.stream.peek() === 34 /* " */) {
          this.stream.next();
          return this.createTokenFromSpan(
              TokenKind.PreprocessorOperator,
              start
          );
      }

      for (const op of Lexer.OPERATORS) {

          // In PROC(/* name */ FIXED), the slash starts a comment, not
          // the replacement opening bracket. Preserve the ordinary '(' so
          // the next token is lexed by lexBlockComment().
          if (op === '(/' && this.stream.peek(0) === 40 /* ( */
              && this.stream.peek(1) === 47 /* / */
              && this.stream.peek(2) === 42 /* * */) {
              continue;
          }

          let matches = true;

          for (let i = 0; i < op.length; i++) {
              if (this.stream.peek(i) !== op.charCodeAt(i)) {
                  matches = false;
                  break;
              }
          }

          if (!matches) {
              continue;
          }

          for (let i = 0; i < op.length; i++) {
              this.stream.next();
          }

          return this.createTokenFromSpan(
              TokenKind.Operator,
              start
          );
      }

      // Unbekanntes Zeichen
      this.stream.next();

      this.problems.error(
          this.location(start),
          `Unexpected character '${this.stream.getText({ start, end: start + 1 })}'.`,
          { code: LexerDiagnosticCode.UnexpectedCharacter }
      );

      return this.createTokenFromSpan(
          TokenKind.Operator,
          start
      );
     
  }
  // -----------------------------
  // Token creation helpers
  // -----------------------------

  private location(start: number, end = this.stream.offset): Location {
    const span: Span = {
      start,
      end
    };

    const location: Location = {
      source: this.stream.getSource(),
      span
    };

    location.source.retainLocation?.(location);
    return location;
  }

  private createZeroLengthToken(kind: TokenKind): Token {
    return createToken(kind, this.location(this.stream.offset, this.stream.offset));
  }

  private createTokenFromSpan(
    kind: TokenKind,
    start: number,
    hexDigitIdentifier = false
  ): Token {
    return createToken(kind, this.location(start), hexDigitIdentifier);
  }

  private createCommentTokenFromSpan(
      commentKind: CommentKind,
      start: number
  ): CommentToken {

      return createCommentToken(
          this.location(start),
          commentKind
      );
  }

  private consumeMalformedIdentifierSuffix(): void {

      while (isIdentifierPart(this.stream.peek())) {
          this.stream.next();
      }
  }  
}

// --------------------------------
// ASCII helper functions
// --------------------------------

function isWhitespace(ch: number): boolean {
  return ch === 32 /* space */ || ch === 9 /* tab */;
}

function isDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57;
}

function isHexDigit(ch: number): boolean {
    return isDigit(ch)
        || (ch >= 65 && ch <= 70)   // A-F
        || (ch >= 97 && ch <= 102); // a-f
}

function isIdentifierStart(ch: number): boolean {
  return (ch >= 65 && ch <= 90) ||     // A-Z
         (ch >= 97 && ch <= 122) ||    // a-z
         ch === 95;                    // _
}

function isIdentifierPart(ch: number): boolean {
  return isIdentifierStart(ch) || isDigit(ch);
}

function isLetter(ch: number): boolean {
  return isUppercase(ch) || isLowercase(ch);
}

function isUppercase(ch: number): boolean {
  return ch >= 65 && ch <= 90;   // A-Z
}

function isLowercase(ch: number): boolean {
  return ch >= 97 && ch <= 122;  // a-z
}

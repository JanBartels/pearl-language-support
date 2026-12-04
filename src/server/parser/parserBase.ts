// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from './parserDiagnosticCode';
import { canonicalOperator, Token, TokenKind } from '../lexer/token';
import { isCompilerControlBoundary } from '../lexer/tokenStream';
import { isReservedPearlWord } from '../lexer/pearlIdentifier';
import { Span } from '../core/span';
import { Location } from '../core/location';
import { SourceValue } from '../core/sourceValue';
import { mapToOriginalLocation } from '../core/sourceOffset';

import { AstNode } from '../ast/astNode';

import { ParserContext } from './parserContext';
import type { CompilerDirectiveSyntax, SwitchedCommentPosition } from './parserCompilerDirectives';
import { ProblemCollection } from '../core/problemCollection';

export abstract class ParserBase {

    constructor(
        protected readonly context: ParserContext
    ) {}

    abstract parse(): AstNode | undefined;

    /** Observe a complete grammar production at its dispatch boundary. */
    protected captureSourceSyntax<T extends AstNode>(parse: () => T | undefined): T | undefined {
        return this.context.sourceSyntax
            ? this.context.sourceSyntax.capture(this.current(), this.problems, parse) : parse();
    }

    protected get problems(): ProblemCollection {
        return this.context.problems;
    }

    protected problemCheckpoint(): number {
        return this.problems.size();
    }

    protected hasProblemsSince(checkpoint: number): boolean {
        return this.problems.size() > checkpoint;
    }

    /*
    ** Hilfsmethoden für den TokenStream
    */

    protected current(): Token {
        return this.context.stream.current();
    }

    protected next(): void {
        this.context.stream.next();
    }

    protected eof(): boolean {
        return this.context.stream.eof();
    }

    protected tokenText(token = this.current()): string {
        return this.context.stream.tokenText(token);
    }

    /** Grammar-facing text, without changing tokenText() or SourceValues. */
    protected syntaxText(token = this.current()): string {
        const text = this.tokenText(token);
        return token.kind === TokenKind.Operator ? canonicalOperator(text) : text;
    }

    protected text(span: Span): string {
       return this.context.stream.getText(span);
    }

    protected location(token = this.current()): Location {
        return mapToOriginalLocation(token.location);
    }
    
    protected tokenKind(token = this.current()): TokenKind {
        return token.kind;
    }

    /*
    ** Hilfsmethoden zum Parsen
    */

    protected sourceValue<T>(
        value: T,
        location?: Location
    ): SourceValue<T> {

        return new SourceValue(value, location);
    }

    protected tokenValue(
        token: Token
    ): SourceValue<string> {

        return new SourceValue(
            this.tokenText(token),
            this.location(token),
            token.location
        );
    }

    protected spanValue(
        span: Span
    ): SourceValue<string> {

        const lexical: Location = { source: this.current().location.source, span };
        return new SourceValue(this.text(span), mapToOriginalLocation(lexical), lexical);
    }    

    protected isAdjacent(
        left: Token,
        right: Token
    ): boolean {

        if (left.location.source !== right.location.source) {
            return false;
        }

        return left.location.span.end === right.location.span.start;
    }

    protected skipTrivia(): void {

        while (!this.eof()) {

            switch (this.tokenKind()) {

                case TokenKind.Newline:
                case TokenKind.Comment:
                    this.next();
                    continue;
            }

            break;
        }
    }

    /** Only call inside a production whose preceding tokens have been consumed.
     * List parsers and post-semicolon trivia must retain the ordinary barrier
     * until the enclosing semantic event has committed the declaration/scope.
     * Structural directives never become trivia.
     */
    protected skipProductionTrivia(): void {
        this.skipTrivia();
        while (this.processSwitchedComment('production')) this.skipTrivia();
    }

    protected processSwitchedComment(position: SwitchedCommentPosition): boolean {
        if (this.tokenKind() !== TokenKind.SwitchedCommentPrefix) return false;
        const prefix = this.tokenValue(this.current());
        const lexical = prefix.lexicalLocation!;
        const identifierLocation = { source: lexical.source,
            span: { start: lexical.span.start + 2, end: lexical.span.end } };
        const identifier = new SourceValue(prefix.value.slice(2), mapToOriginalLocation(identifierLocation), identifierLocation);
        let end = lexical.span.end;
        const text = lexical.source.text;
        while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
        const payload = { source: lexical.source, span: { start: lexical.span.end, end } };
        const enabled = this.context.compilerDirectives?.processSwitchedComment?.({ prefix, identifier, payload }, position);
        if (enabled) this.context.stream.enableSwitchedComment?.();
        this.next();
        return true;
    }

    protected isReservedWord(token?: Token): boolean {

        const text = this.tokenText(token);

        return isReservedPearlWord(text);
    }

    protected isKeyword(
        keywords: string | readonly string[],
        token: Token = this.current()
    ): boolean {

        if (this.tokenKind(token) !== TokenKind.Identifier) {
            return false;
        }

        const list = Array.isArray(keywords)
            ? keywords
            : [keywords];

        return list.includes(this.tokenText(token));
    }

    protected acceptKeyword(
        keywords: string | readonly string[]
    ): Token | undefined {

        if (!this.isKeyword(keywords)) {
            return undefined;
        }

        const token = this.current();

        this.next();
        return token;
    }

    protected expectKeyword(
        keywords: string | readonly string[],
        message?: string
    ): Token | undefined {

        const token = this.acceptKeyword(keywords);

        if (token) {
            return token;
        }

        const list = Array.isArray(keywords)
            ? keywords
            : [keywords];

        const expected =
            list.length === 1
                ? `'${list[0]}'`
                : `one of ${list.map(k => `'${k}'`).join(", ")}`;

        this.context.problems.error(
            this.location(token),
            message ?? `Expected ${expected}.`,
            { code: ParserDiagnosticCode.ExpectedKeyword }
        );

        return undefined;
    }

    protected isOperator(
        operators: string | readonly string[],
        token: Token = this.current()
    ): boolean {

        if (this.tokenKind(token) !== TokenKind.Operator) {
            return false;
        }

        const list = Array.isArray(operators)
            ? operators
            : [operators];

        return list.includes(this.syntaxText(token));
    }

    protected acceptOperator(
        operators: string | readonly string[]
    ): Token | undefined {

        const token = this.current();
        if (!this.isOperator(operators, token)) {
            return undefined;
        }
        
        this.next();
        return token;
    }

    protected expectOperator(
        operators: string | readonly string[],
        message?: string
    ): Token | undefined {

        const token = this.acceptOperator(operators);

        if (token) {
            return token;
        }

        const list = typeof operators === 'string' ? [operators] : operators;

        const expected =
            list.length === 1
                ? `'${list[0]}'`
                : `one of ${list.map(op => `'${op}'`).join(", ")}`;

        this.context.problems.error(
            this.location(token),
            message ?? `Expected ${expected}.`,
            { code: this.expectedOperatorCode(list) }
        );

        return undefined;
    }

    /** Delimiter expectations are independent of the caller's wording. */
    private expectedOperatorCode(operators: readonly string[]): ParserDiagnosticCode {
        if (operators.length !== 1) return ParserDiagnosticCode.ExpectedOperator;
        switch (operators[0]) {
            case ';': return ParserDiagnosticCode.ExpectedSemicolon;
            case ',': return ParserDiagnosticCode.ExpectedComma;
            case ':': return ParserDiagnosticCode.ExpectedColon;
            case '=': return ParserDiagnosticCode.ExpectedEquals;
            case '(': return ParserDiagnosticCode.ExpectedOpeningParenthesis;
            case ')': return ParserDiagnosticCode.ExpectedClosingParenthesis;
            case '[': return ParserDiagnosticCode.ExpectedOpeningBracket;
            case ']': return ParserDiagnosticCode.ExpectedClosingBracket;
            default: return ParserDiagnosticCode.ExpectedOperator;
        }
    }

    protected isIdentifier(
        token: Token = this.current()
    ): boolean {

        return token.kind === TokenKind.Identifier
            && !this.isReservedWord(token);
    }

    protected acceptIdentifier(): Token | undefined {

        const token = this.current();

        if (!this.isIdentifier(token)) {
            return undefined;
        }

        this.next();

        return token;
    }

    protected expectIdentifier(message?: string): Token | undefined {

        const token = this.current();

        if (this.isIdentifier(token)) {
            this.next();
            return token;
        }

        this.context.problems.error(
            this.location(token),
            message ?? "Expected an identifier.",
            { code: ParserDiagnosticCode.ExpectedIdentifier }
        );

        return undefined;
    }

    protected isIntegerLiteral(
        token: Token = this.current()
    ): boolean {

        return this.tokenKind(token) === TokenKind.IntegerLiteral;
    }

    protected acceptIntegerLiteral(): Token | undefined {

        const token = this.current();

        if (!this.isIntegerLiteral(token)) {
            return undefined;
        }

        this.next();
        return token;
    }

    protected expectIntegerLiteral(message?: string): Token | undefined {

        const token = this.current();

        if (this.isIntegerLiteral(token)) {
            this.next();
            return token;
        }

        this.context.problems.error(
            this.location(token),
            message ?? "Expected an integer literal.",
            { code: ParserDiagnosticCode.ExpectedIntegerLiteral }
        );

        return undefined;
    }

    protected isFloatingPointLiteral(
        token: Token = this.current()
    ): boolean {

        return this.tokenKind(token) === TokenKind.FloatingPointLiteral;
    }

    protected acceptFloatingPointLiteral(): Token | undefined {

        const token = this.current();

        if (!this.isFloatingPointLiteral(token)) {
            return undefined;
        }

        this.next();
        return token;
    }

    protected expectFloatingPointLiteral(message?: string): Token | undefined {

        const token = this.current();

        if (this.isFloatingPointLiteral(token)) {
            this.next();
            return token;
        }

        this.context.problems.error(
            this.location(token),
            message ?? "Expected a floating-point literal.",
            { code: ParserDiagnosticCode.ExpectedFloatingPointLiteral }
        );

        return undefined;
    }

    protected isNumberLiteral(
        token: Token = this.current()
    ): boolean {

        return this.isIntegerLiteral(token)
            || this.isFloatingPointLiteral(token);
    }

    protected acceptNumberLiteral(): Token | undefined {

        const token = this.current();

        if (!this.isNumberLiteral(token)) {
            return undefined;
        }

        this.next();
        return token;
    }

    protected expectNumberLiteral(message?: string): Token | undefined {

        const token = this.current();

        if (this.isNumberLiteral(token)) {
            this.next();
            return token;
        }

        this.context.problems.error(
            this.location(token),
            message ?? "Expected a numeric literal.",
            { code: ParserDiagnosticCode.ExpectedNumberLiteral }
        );

        return undefined;
    }

    protected validateIntegerLiteral(
        literal: SourceValue<string> | undefined,
        minimum: number,
        maximum: number,
        name: string
    ): boolean {

        if (!literal) {
            return false;
        }

        const value = Number(literal.value);

        if (!Number.isInteger(value)) {
            this.problems.error(
                literal.location!,
                `${name} must be an integer.`,
                { code: ParserDiagnosticCode.ExpectedIntegerValue }
            );
            return false;
        }

        if (value < minimum || value > maximum) {
            this.problems.error(
                literal.location!,
                `${name} must be in the range ${minimum} to ${maximum}.`,
                { code: ParserDiagnosticCode.IntegerOutOfRange }
            );
            return false;
        }

        return true;
    }

    protected isHexLiteral(
        token: Token = this.current()
    ): boolean {

        return this.tokenKind(token) === TokenKind.HexLiteral;
    }

    protected acceptHexLiteral(): Token | undefined {

        const token = this.current();

        if (!this.isHexLiteral(token)) {
            return undefined;
        }

        this.next();

        return token;
    }

    protected expectHexLiteral(message?: string): Token | undefined {

        const token = this.current();

        if (this.isHexLiteral(token)) {
            this.next();
            return token;
        }

        this.context.problems.error(
            this.location(token),
            message ?? 'Expected a hexadecimal literal.',
            { code: ParserDiagnosticCode.ExpectedHexLiteral }
        );

        return undefined;
    }

    protected validateHexLiteralLength(
        literal: SourceValue<string> | undefined,
        digits: number | readonly number[],
        name: string
    ): boolean {

        if (!literal) {
            return false;
        }

        // '$' ist Teil des Quelltexts, aber keine Hexziffer.
        const count = literal.value.length - 1;
        const allowed = typeof digits === 'number' ? [digits] : digits;

        if (!allowed.includes(count)) {
            const requirement = allowed.length === 1
                ? `exactly ${allowed[0]}`
                : allowed.join(' or ');
            this.problems.error(
                literal.location!,
                `${name} requires ${requirement} hexadecimal digits.`,
                { code: ParserDiagnosticCode.InvalidHexLiteralLength }
            );
            return false;
        }

        return true;
    }

    protected isHexDigitSequence(
        token: Token = this.current()
    ): boolean {

        // FF0F0006 and BEEF are identifiers lexically, but the lexer also
        // marks their all-hex spelling. Only grammar positions using this
        // helper treat them as hexadecimal values.
        return this.tokenKind(token) === TokenKind.HexDigitSequence
            || (this.tokenKind(token) === TokenKind.Identifier
                && token.hexDigitIdentifier === true);
    }

    /**
     * Akzeptiert eine Folge von Hexziffern ohne '$'-Präfix.
     *
     * Dieses Token ist kein reguläres PEARL-Literal, sondern wird ausschließlich
     * für die historischen Hexzahlen in BU(...) und EV(...) verwendet.
     * Auch Identifier mit lexikalischer Hex-Alternative werden hier akzeptiert.
     */
    protected acceptHexDigitSequence(): Token | undefined {

        const token = this.current();

        if (!this.isHexDigitSequence(token)) {
            return undefined;
        }

        this.next();

        return token;
    }

    /**
     * Erwartet eine Folge von Hexziffern ohne '$'-Präfix.
     *
     * Dieses Token ist kein reguläres PEARL-Literal, sondern wird ausschließlich
     * für die historischen Hexzahlen in BU(...) und EV(...) verwendet.
     * Auch Identifier mit lexikalischer Hex-Alternative werden hier akzeptiert.
     */
    protected expectHexDigitSequence(
        message?: string
    ): Token | undefined {

        const token = this.current();

        if (this.isHexDigitSequence(token)) {
            this.next();
            return token;
        }

        this.context.problems.error(
            this.location(token),
            message ?? 'Expected a hexadecimal digit sequence.',
            { code: ParserDiagnosticCode.ExpectedHexDigitSequence }
        );

        return undefined;
    }

    protected validateHexDigitSequenceLength(
        literal: SourceValue<string> | undefined,
        minimumDigits: number,
        maximumDigits: number,
        name: string
    ): boolean {

        if (!literal) {
            return false;
        }

        const count = literal.value.length;
        if (count < minimumDigits || count > maximumDigits) {
            this.problems.error(
                literal.location!,
                `${name} must consist of ${minimumDigits} to ${maximumDigits} hexadecimal digits.`,
                { code: ParserDiagnosticCode.InvalidHexDigitSequenceLength }
            );
            return false;
        }

        return true;
    }

    protected isStringLiteral(
        token: Token = this.current()
    ): boolean {

        return this.tokenKind(token) === TokenKind.StringLiteral;
    }

    protected acceptStringLiteral(): Token | undefined {

        const token = this.current();

        if (!this.isStringLiteral(token)) {
            return undefined;
        }

        this.next();
        return token;
    }

    protected expectStringLiteral(message?: string): Token | undefined {

        const token = this.current();

        if (this.isStringLiteral(token)) {
            this.next();
            return token;
        }

        this.context.problems.error(
            this.location(token),
            message ?? "Expected a string literal.",
            { code: ParserDiagnosticCode.ExpectedStringLiteral }
        );

        return undefined;
    }

    protected isBitLiteral(
        token: Token = this.current()
    ): boolean {

        return this.tokenKind(token) === TokenKind.BitLiteral;
    }

    protected acceptBitLiteral(): Token | undefined {

        const token = this.current();

        if (!this.isBitLiteral(token)) {
            return undefined;
        }

        this.next();

        return token;
    }

    protected expectBitLiteral(message?: string): Token | undefined {

        const token = this.current();

        if (this.isBitLiteral(token)) {
            this.next();
            return token;
        }

        this.context.problems.error(
            this.location(token),
            message ?? "Expected a bit literal.",
            { code: ParserDiagnosticCode.ExpectedBitLiteral }
        );

        return undefined;
    }

    /*
    ** Hilfsparser
    */

    protected acceptComma(): boolean {

        this.skipTrivia();

        const accepted = this.acceptOperator(',') !== undefined;

        this.skipTrivia();

        return accepted;
    }

    protected expectComma(
        message?: string
    ): boolean {

        this.skipTrivia();

        const ok = this.expectOperator(',', message ) !== undefined;

        this.skipTrivia();

        return ok;
    }

    protected acceptSemicolon(): boolean {

        this.skipTrivia();

        const accepted = this.acceptOperator(';') !== undefined;

        this.skipTrivia();

        return accepted;
    }

    protected expectSemicolon(
        message?: string
    ): boolean {

        this.skipTrivia();

        const ok = this.expectOperator(';', message) !== undefined;

        this.skipTrivia();

        return ok;
    }

    protected acceptColon(): boolean {

        this.skipTrivia();

        const accepted = this.acceptOperator(':') !== undefined;

        this.skipTrivia();

        return accepted;
    }

    protected expectColon(
        message?: string
    ): boolean {

        this.skipTrivia();

        const ok = this.expectOperator(':', message) !== undefined;

        this.skipTrivia();

        return ok;
    }

    protected acceptEquals(): boolean {

        this.skipTrivia();

        const accepted = this.acceptOperator('=') !== undefined;

        this.skipTrivia();

        return accepted;
    }

    protected expectEquals(
        message?: string
    ): boolean {

        this.skipTrivia();

        const ok = this.expectOperator('=', message) !== undefined;

        this.skipTrivia();

        return ok;
    }

    protected acceptLeftParenthesis(): boolean {

        this.skipTrivia();

        const accepted = this.acceptOperator('(') !== undefined;

        this.skipTrivia();

        return accepted;
    }

    protected expectLeftParenthesis(
        message?: string
    ): boolean {

        this.skipTrivia();

        const ok = this.expectOperator('(', message) !== undefined;

        this.skipTrivia();

        return ok;
    }

    protected acceptRightParenthesis(): boolean {

        this.skipTrivia();

        const accepted = this.acceptOperator(')') !== undefined;

        this.skipTrivia();

        return accepted;
    }

    protected expectRightParenthesis(
        message?: string
    ): boolean {

        this.skipTrivia();

        const ok = this.expectOperator(')', message) !== undefined;

        this.skipTrivia();

        return ok;
    }

    protected acceptLeftBracket(): boolean {

        this.skipTrivia();

        const accepted = this.acceptOperator('[') !== undefined;

        this.skipTrivia();

        return accepted;
    }

    protected expectLeftBracket(
        message?: string
    ): boolean {

        this.skipTrivia();

        const ok = this.expectOperator('[', message) !== undefined;

        this.skipTrivia();

        return ok;
    }

    protected acceptRightBracket(): boolean {

        this.skipTrivia();

        const accepted = this.acceptOperator(']') !== undefined;

        this.skipTrivia();

        return accepted;
    }

    protected expectRightBracket(
        message?: string
    ): boolean {

        this.skipTrivia();

        const ok = this.expectOperator(']', message) !== undefined;

        this.skipTrivia();

        return ok;
    }

    /**
     * Liest eine Hexzahl für BU(...) und EV(...).
     *
     * PEARL erlaubt an diesen Stellen Hexzahlen ohne '$'-Präfix.
     * Daher werden numerische Literale über acceptNumberLiteral()
     * sowie HexDigitSequence und lexikalisch mehrdeutige Identifier mit
     * ausschließlich A...F / 0...9 akzeptiert.
     */
    protected parseHexNumber(
        message?: string
    ): SourceValue<string> | undefined {
        
        const number = this.acceptNumberLiteral();
        if (number) {
            return this.tokenValue(number);
        }

        const hex = this.acceptHexDigitSequence();
        if (hex) {
            return this.tokenValue(hex);
        }

        this.context.problems.error(
            this.location(),
            message ?? 'Expected a hexadecimal number.',
            { code: ParserDiagnosticCode.ExpectedHexNumber }
        );

        return undefined;
    }

    protected parseDirection(): SourceValue<string> | undefined {

        this.skipTrivia();

        const token = this.current();

        if (this.acceptOperator('->')) {
            return this.tokenValue(token);
        }

        if (this.acceptOperator('<-')) {
            return this.tokenValue(token);
        }

        if (this.acceptOperator('<->')) {
            return this.tokenValue(token);
        }

        return undefined;
    }

    /*
    ** Hilfsmethoden für Recovery
    */

    protected isCompilerControlBoundary(): boolean {
        return isCompilerControlBoundary(this.current());
    }

    /** Capture exactly one directive at an explicit production boundary.
     * Do not use skipTrivia/acceptSemicolon: those may fetch the next branch.
     * Recovery inside a production may stop here, but never dispatch itself.
     */
    protected readCompilerDirective(): CompilerDirectiveSyntax | undefined {
        if (this.tokenKind() !== TokenKind.CompilerDirective) return undefined;

        const keyword = this.tokenValue(this.current());
        this.next();
        const args: Token[] = [];
        const include = keyword.value === '#INCLUDE';
        let termination: CompilerDirectiveSyntax['termination'];
        let terminator: Token;
        while (true) {
            terminator = this.current();
            if (terminator.kind === TokenKind.EOF) {
                termination = 'eof';
                break;
            }
            if (include && terminator.kind === TokenKind.CompilerIncludeLine) {
                termination = 'include-line';
                this.next();
                break;
            }
            if (!include && isCompilerControlBoundary(terminator)) {
                termination = 'next-directive';
                break;
            }
            if (terminator.kind === TokenKind.Newline) {
                termination = 'newline';
                this.next();
                break;
            }
            if (!include && this.isOperator(';', terminator)) {
                termination = 'semicolon';
                this.next();
                break;
            }
            args.push(terminator);
            this.next();
        }

        return { keyword, arguments: args, terminator, termination };
    }

    protected synchronize(tokens: readonly string[]): void {

        while (!this.eof()) {

            if (this.isCompilerControlBoundary() || this.isOperator(tokens) ||
                this.isKeyword(tokens)) {
                return;
            }

            this.next();
        }
    }
}

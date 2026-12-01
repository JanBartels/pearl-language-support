// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { Token, TokenKind } from './token';

/** A compiler lookahead cannot inspect tokens beyond either boundary.
 * A directive is a real token, not EOF; consuming it releases the barrier.
 */
export function isLookaheadBoundary(token: Token): boolean {
    return token.kind === TokenKind.EOF || token.kind === TokenKind.CompilerDirective
        || token.kind === TokenKind.CompilerIncludeLine;
}
import { Span } from '../core/span';

/** Forward-only token access. Lookahead belongs to a separate buffering layer. */
export interface ForwardTokenStream {

    /**
     * Liefert das aktuelle Token.
     */
    current(): Token;

    /**
     * Bewegt den Stream um ein Token weiter.
     */
    next(): void;

    /**
     * Prüft, ob das Ende des Streams erreicht wurde.
     */
    eof(): boolean;

    /**
     * Gibt den Text des Tokens zurück
     */
    tokenText(token: Token): string;

    /**
     * Gibt den Originaltext des Spans zurück
     */
    getText(span: Span): string;    
}

export interface TokenStream extends ForwardTokenStream {

    /**
     * Liefert ein Token relativ zur aktuellen Position,
     * ohne den Stream weiterzubewegen.
     * Compiler-Lookahead liefert bei einer Barriere das Grenztoken
     * auch fuer groessere Offsets; Suchschleifen muessen dort enden.
     */
    peek(offset?: number): Token;
}

export interface TokenMark {
    // abstract
}

export interface SeekableTokenStream extends TokenStream {

    mark(): TokenMark;

    reset(mark: TokenMark): void;
}

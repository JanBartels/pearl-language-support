// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Span } from '../core/span';
import { TokenKind, type Token } from '../lexer/token';
import { isLookaheadBoundary, type ForwardTokenStream, type TokenStream } from '../lexer/tokenStream';

/** Lazy lookahead over a forward-only preprocessed stream.
 * Macro expansion remains owned by the preprocessor. The parser can inspect
 * ambiguous statement tails without consuming the tokens it inspects.
 * No expression is parsed twice and no speculative parser diagnostics are produced.
 * Fetching raw tokens may produce lexical diagnostics in the lexer's own sink.
 * Fetching raw tokens is not a semantic commit: only the enclosing grammar
 * production may notify ParserSemanticEvents. Internal directive evaluation
 * must not be introduced as an implicit side effect of this lookahead.
 */
export class LookaheadTokenStream implements TokenStream {
    private readonly pending: Token[] = [];

    constructor(private readonly input: ForwardTokenStream,
        private readonly onConsume?: (token: Token) => void) {}

    current(): Token {
        if (this.pending.length === 0) this.pending.push(this.input.current());
        return this.pending[0]!;
    }

    peek(offset = 0): Token {
        if (offset < 0) throw new RangeError('Negative token lookahead.');
        this.current();
        while (this.pending.length <= offset
            && !isLookaheadBoundary(this.pending[this.pending.length - 1]!)) {
            this.input.next();
            this.pending.push(this.input.current());
        }
        return this.pending[Math.min(offset, this.pending.length - 1)]!;
    }

    enableSwitchedComment(): void {
        if (this.current().kind !== TokenKind.SwitchedCommentPrefix || this.pending.length !== 1
            || !this.input.enableSwitchedComment) throw new Error('Cannot enable switched-comment tail.');
        this.input.enableSwitchedComment();
    }

    next(): void {
        if (this.eof()) return;
        // Only consuming the current directive releases its lookahead barrier.
        // Never fetch the successor as a side effect of consumption.
        const consumed = this.pending.shift()!;
        this.onConsume?.(consumed);
        if (this.pending.length === 0) this.input.next();
    }
    eof(): boolean { return this.current().kind === TokenKind.EOF; }
    tokenText(token: Token): string { return this.input.tokenText(token); }
    getText(span: Span): string { return this.input.getText(span); }
}

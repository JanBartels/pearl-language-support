// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Span } from '../core/span';
import type { Location } from '../core/location';
import type { ProblemCollection } from '../core/problemCollection';
import type { Source } from '../source/source';
import type { Logger } from '../utility/logging/logger';
import { Lexer } from './lexer';
import { TokenKind, isCommentToken, type Token, type CommentToken } from './token';
import type { ForwardTokenStream } from './tokenStream';

/** On-demand compiler lexer. The parser's LookaheadTokenStream owns buffering. */
export class LexerTokenStream implements ForwardTokenStream {
    private readonly lexer: Lexer;
    private token: Token | undefined;
    private readonly collectedComments: CommentToken[] = [];

    constructor(
        private readonly source: Source,
        problems: ProblemCollection,
        logger: Logger,
        private readonly activity?: { isActive(): boolean }
    ) {
        this.lexer = new Lexer(source, problems, logger, 'compiler');
    }

    /** Lexical comments encountered so far, in input order, exactly once. */
    get comments(): readonly CommentToken[] {
        return this.collectedComments;
    }

    get inactiveConditionalLocations(): readonly Location[] {
        return this.lexer.inactiveConditionalLocations;
    }

    current(): Token {
        if (this.token === undefined) {
            const active = this.activity?.isActive() ?? true;
            this.token = active ? this.lexer.nextToken() : this.lexer.nextInactiveToken();
            if (active && isCommentToken(this.token)) this.collectedComments.push(this.token);
        }
        return this.token;
    }

    enableSwitchedComment(): void {
        if (this.current().kind !== TokenKind.SwitchedCommentPrefix) throw new Error('Expected switched-comment prefix.');
        this.lexer.enableSwitchedComment();
    }

    next(): void {
        // Consume only the current token. Do not fetch its successor yet.
        // Keep the EOF token stable for all subsequent accesses.
        if (!this.eof()) this.token = undefined;
    }

    eof(): boolean {
        return this.current().kind === TokenKind.EOF;
    }

    tokenText(token: Token): string {
        return token.location.source.getText(token.location.span);
    }

    getText(span: Span): string {
        return this.source.getText(span);
    }
}

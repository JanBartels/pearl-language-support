// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { ProblemCollection } from '../../core/problemCollection';
import type { Logger } from '../../utility/logging/logger';
import { ArrayTokenStream } from '../../lexer/arrayTokenStream';
import { Token, TokenKind } from '../../lexer/token';
import { ParserContext } from '../parserContext';
import type { CompilerDirectiveSyntax } from '../parserCompilerDirectives';

/** A finite argument stream with its own EOF; never reads the main stream. */
export function createCompilerDirectiveArgumentContext(
    syntax: CompilerDirectiveSyntax, problems: ProblemCollection, logger: Logger
): ParserContext {
    const { source, span } = syntax.terminator.location;
    const end: Token = { kind: TokenKind.EOF, location: { source, span: { start: span.start, end: span.start } } };
    return new ParserContext(new ArrayTokenStream([...syntax.arguments, end], source), problems, logger);
}

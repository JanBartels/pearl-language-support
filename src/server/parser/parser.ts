// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ForwardTokenStream } from '../lexer/tokenStream';
import { ProblemCollection } from '../core/problemCollection';

import { AstNode } from '../ast/astNode';
import { ParserContext } from './parserContext';
import { TranslationUnitParser } from './module/translationUnitParser';
import { LookaheadTokenStream } from './lookaheadTokenStream';

import { Logger } from '../utility/logging/logger';
import type { ParserSemanticEvents } from './parserSemanticEvents';
import type { SourceSyntaxCollector } from './sourceSyntaxCollector';
import type { ParserCompilerDirectives } from './parserCompilerDirectives';

export class Parser {

    constructor(
        private readonly stream: ForwardTokenStream,
        private readonly problems: ProblemCollection,
        private readonly logger: Logger,
        private readonly semanticEvents?: ParserSemanticEvents,
        private readonly compilerDirectives?: ParserCompilerDirectives,
        private readonly sourceSyntax?: SourceSyntaxCollector
    ) {}

    parse(): AstNode {

        const context = new ParserContext(
            new LookaheadTokenStream(this.stream, this.sourceSyntax
                ? token => this.sourceSyntax!.consumed(token) : undefined),
            this.problems,
            this.logger,
            this.semanticEvents,
            this.compilerDirectives,
            this.sourceSyntax
        );
        
        return new TranslationUnitParser(context).parse();
    }
}

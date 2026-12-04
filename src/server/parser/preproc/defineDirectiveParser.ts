// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../parserDiagnosticCode';
import { ParserBase } from '../parserBase';
import { ParserContext } from '../parserContext';
import { CompilerDirectiveSyntax } from '../parserCompilerDirectives';
import { createCompilerDirectiveArgumentContext } from './compilerDirectiveArgumentContext';
import { DefineDeclarationNode } from '../../ast/preproc/defineDeclarationNode';
import { CompilerConstantExpressionParser } from './compilerConstantExpressionParser';

/** Parse only the already captured directive arguments. The local EOF is
 * the end of this finite argument list, not the end of the compiler stream.
 */
export class DefineDirectiveParser extends ParserBase {
    constructor(context: ParserContext, private readonly syntax: CompilerDirectiveSyntax) {
        super(createCompilerDirectiveArgumentContext(syntax, context.problems, context.logger));
    }

    override parse(): DefineDeclarationNode | undefined {
        const checkpoint = this.problemCheckpoint();
        this.skipTrivia();
        const name = this.expectIdentifier('Expected a constant name after #DEFINE.');
        if (!name) return undefined;
        this.skipTrivia();
        const equals = this.acceptOperator('=');
        this.skipTrivia();
        const expression = new CompilerConstantExpressionParser(this.context).parse();
        this.skipTrivia();
        if (!this.eof() && !this.hasProblemsSince(checkpoint)) this.problems.error(this.location(),
            `Unexpected token '${this.tokenText()}' in #DEFINE.`,
            { code: ParserDiagnosticCode.UnexpectedCompilerDirectiveToken });
        if (this.syntax.termination === 'next-directive' && !this.hasProblemsSince(checkpoint)) {
            this.problems.error(this.location(), 'Expected semicolon or newline after #DEFINE.', { code: ParserDiagnosticCode.ExpectedCompilerDirectiveTerminator });
        }
        if (!expression || this.hasProblemsSince(checkpoint)) return undefined;
        return new DefineDeclarationNode(this.syntax.keyword, this.tokenValue(name),
            equals ? this.tokenValue(equals) : undefined, expression,
            this.syntax.termination === 'semicolon' ? this.tokenValue(this.syntax.terminator) : undefined);
    }
}

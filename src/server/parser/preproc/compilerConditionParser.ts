// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../parserDiagnosticCode';
import type { CompilerConstantExpressionNode } from '../../ast/preproc/compilerConstantExpressionNode';
import type { ProblemCollection } from '../../core/problemCollection';
import type { SourceValue } from '../../core/sourceValue';
import type { Logger } from '../../utility/logging/logger';
import { ParserBase } from '../parserBase';
import type { CompilerDirectiveSyntax } from '../parserCompilerDirectives';
import { CompilerConstantExpressionParser } from './compilerConstantExpressionParser';
import { createCompilerDirectiveArgumentContext } from './compilerDirectiveArgumentContext';

/** Conditional syntax is kept separate from the effective PEARL AST. */
export type CompilerConditionSyntax =
    | { readonly kind: 'if'; readonly keyword: SourceValue<string>; readonly expression: CompilerConstantExpressionNode }
    | { readonly kind: 'ifdef' | 'ifudef'; readonly keyword: SourceValue<string>; readonly identifier: SourceValue<string> };

/** RTOS-UH 5.2.3. Consume one bounded directive frame, not the next statement. */
export class CompilerConditionParser extends ParserBase {
    constructor(private readonly syntax: CompilerDirectiveSyntax, problems: ProblemCollection, logger: Logger) {
        super(createCompilerDirectiveArgumentContext(syntax, problems, logger));
    }

    override parse(): never { throw new Error('Use CompilerConditionParser.parseCondition().'); }

    parseCondition(): CompilerConditionSyntax | undefined {
        const keyword = this.syntax.keyword;
        const checkpoint = this.problemCheckpoint();
        this.skipTrivia();
        let result: CompilerConditionSyntax | undefined;
        switch (keyword.value) {
            case '#IF': {
                const expression = new CompilerConstantExpressionParser(this.context).parse();
                if (expression) result = { kind: 'if', keyword, expression };
                break;
            }
            case '#IFDEF':
            case '#IFUDEF': {
                const identifier = this.expectIdentifier(`Expected a constant name after ${keyword.value}.`);
                if (identifier) result = { kind: keyword.value === '#IFDEF' ? 'ifdef' : 'ifudef', keyword,
                    identifier: this.tokenValue(identifier) };
                break;
            }
            default: throw new Error(`Not an opening compiler conditional directive: ${keyword.value}`);
        }
        this.skipTrivia();
        if (!this.eof() && !this.hasProblemsSince(checkpoint)) {
            this.problems.error(this.location(), `Unexpected token '${this.tokenText()}' in ${keyword.value}.`, { code: ParserDiagnosticCode.UnexpectedCompilerDirectiveToken });
        }
        if (this.syntax.termination === 'next-directive' && !this.hasProblemsSince(checkpoint)) {
            this.problems.error(this.location(), `Expected semicolon or newline after ${keyword.value}.`, { code: ParserDiagnosticCode.ExpectedCompilerDirectiveTerminator });
        }
        return this.hasProblemsSince(checkpoint) ? undefined : result;
    }
}

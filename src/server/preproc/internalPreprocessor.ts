// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { PreprocDiagnosticCode } from './preprocDiagnosticCode';
import type { ProblemCollection } from '../core/problemCollection';
import { TokenKind } from '../lexer/token';
import type { CompilerDirectivePosition, CompilerDirectiveSyntax, ParserCompilerDirectives, SwitchedCommentPosition, SwitchedCommentSyntax } from '../parser/parserCompilerDirectives';
import type { DefineDeclarationNode } from '../ast/preproc/defineDeclarationNode';
import type { CompilerIncludeSyntax } from '../parser/preproc/compilerIncludeParser';
import { CompilerConditionParser } from '../parser/preproc/compilerConditionParser';
import type { EarlySemanticPass } from '../semantic/earlySemanticPass';
import type { Logger } from '../utility/logging/logger';
import { CompilerConditionEvaluator } from './compilerConditionEvaluator';
import type { CompilerConditionalBlock } from './compilerConditionalBlock';
import { ConditionalStack } from './conditionalStack';
import type { CompilerIncludeManager } from './compilerIncludeManager';
import type { SwitchedComment } from './switchedComment';
import { SwitchedCommentEvaluator } from './switchedCommentEvaluator';

type OpenBlock = Omit<CompilerConditionalBlock, 'elseDirective' | 'finDirective'> & {
    elseDirective: CompilerDirectiveSyntax | undefined;
};

/** Compiler-side conditional state, independent of the external preprocessor.
 * Token acquisition consults isActive() before requesting the next token.
 * Only the parser dispatches structural directives, never lookahead.
 */
export class InternalPreprocessor implements ParserCompilerDirectives {
    private readonly conditionals = new ConditionalStack();
    private readonly open: OpenBlock[] = [];
    private readonly completed: CompilerConditionalBlock[] = [];
    private readonly evaluator: CompilerConditionEvaluator;
    private readonly switchEvaluator: SwitchedCommentEvaluator;
    private readonly completedSwitches: SwitchedComment[] = [];

    get switchedComments(): readonly SwitchedComment[] { return this.completedSwitches; }

    constructor(early: EarlySemanticPass, private readonly problems: ProblemCollection, private readonly logger: Logger,
        private readonly includes?: CompilerIncludeManager) {
        this.evaluator = new CompilerConditionEvaluator(early);
        this.switchEvaluator = new SwitchedCommentEvaluator(early);
    }

    isActive(): boolean { return this.conditionals.isActive(); }
    depth(): number { return this.conditionals.depth(); }

    /** Closed blocks in closing order, including EOF recovery. */
    get blocks(): readonly CompilerConditionalBlock[] { return this.completed; }

    processSwitchedComment(syntax: SwitchedCommentSyntax, position: SwitchedCommentPosition): boolean {
        if (!this.isActive()) return false;
        const result = this.switchEvaluator.evaluate(syntax);
        this.completedSwitches.push({ syntax, position, result });
        return result.active;
    }

    processDirective(directive: CompilerDirectiveSyntax, position: CompilerDirectivePosition,
        _definition?: DefineDeclarationNode, include?: CompilerIncludeSyntax): void {
        switch (directive.keyword.value) {
            case '#IF':
            case '#IFDEF':
            case '#IFUDEF': {
                const parentActive = this.isActive();
                const condition = parentActive
                    ? new CompilerConditionParser(directive, this.problems, this.logger).parseCondition()
                    : undefined;
                const result = parentActive
                    ? this.evaluator.evaluate(condition)
                    : { kind: 'skipped', active: false } as const;
                this.open.push({ ifDirective: directive, position, condition, result, parentActive, elseDirective: undefined });
                this.conditionals.enterIf(result.active);
                return;
            }
            case '#ELSE': {
                const current = this.open[this.open.length - 1];
                if (!current) {
                    this.report(directive, PreprocDiagnosticCode.UnmatchedCompilerElse, '#ELSE without matching #IF/#IFDEF/#IFUDEF.');
                    return;
                }
                if (current.elseDirective) {
                    this.report(directive, PreprocDiagnosticCode.DuplicateCompilerElse, 'Multiple #ELSE directives.');
                    return;
                }
                if (current.parentActive) this.checkEmptyArguments(directive);
                current.elseDirective = directive;
                this.conditionals.handleElse();
                return;
            }
            case '#FIN': {
                const current = this.open[this.open.length - 1];
                if (!current) {
                    this.report(directive, PreprocDiagnosticCode.UnmatchedCompilerFin, '#FIN without matching #IF/#IFDEF/#IFUDEF.');
                    return;
                }
                if (current.parentActive) this.checkEmptyArguments(directive);
                this.close(directive);
                return;
            }
            case '#DEFINE':
                // The grammar parser already introduced the symbol. Inactive
                // DEFINE never reaches the grammar in the compiler pipeline.
                return;
            case '#INCLUDE':
                // A malformed frame has already been diagnosed by the parser.
                if (include && this.isActive()) {
                    if (this.includes) this.includes.execute(include);
                    else this.report(directive, PreprocDiagnosticCode.UnsupportedCompilerDirective, 'Unsupported compiler directive \'#INCLUDE\'.');
                }
                return;
            default:
                if (this.isActive()) this.report(directive, PreprocDiagnosticCode.UnsupportedCompilerDirective, `Unsupported compiler directive '${directive.keyword.value}'.`);
        }
    }

    /** Call once at translation-unit EOF, not at a grammar scope exit. */
    finish(): void {
        while (this.open.length > 0) {
            this.report(this.open[this.open.length - 1]!.ifDirective, PreprocDiagnosticCode.MissingCompilerFin, 'Missing #FIN for compiler conditional.');
            this.close(undefined);
        }
    }

    private close(finDirective: CompilerDirectiveSyntax | undefined): void {
        const block = this.open.pop()!;
        this.conditionals.leaveConditional();
        this.completed.push({ ...block, finDirective });
    }

    private checkEmptyArguments(directive: CompilerDirectiveSyntax): void {
        const extra = directive.arguments.find(token => token.kind !== TokenKind.Comment && token.kind !== TokenKind.Newline);
        if (extra) this.report(directive, PreprocDiagnosticCode.UnexpectedCompilerDirectiveArguments, `Unexpected arguments after ${directive.keyword.value}.`);
        else if (directive.termination === 'next-directive') {
            this.report(directive, PreprocDiagnosticCode.ExpectedCompilerDirectiveTerminator, `Expected semicolon or newline after ${directive.keyword.value}.`);
        }
        // Structural recovery still processes the branch transition/close.
    }

    private report(directive: CompilerDirectiveSyntax, code: PreprocDiagnosticCode, message: string): void {
        this.problems.error(directive.keyword.location ?? directive.terminator.location, message, { code });
    }
}

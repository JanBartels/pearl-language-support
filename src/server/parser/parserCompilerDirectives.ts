// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceValue } from '../core/sourceValue';
import type { Token } from '../lexer/token';
import type { Location } from '../core/location';
import type { CompilerIncludeSyntax } from './preproc/compilerIncludeParser';
import type { DefineDeclarationNode } from '../ast/preproc/defineDeclarationNode';

/** The enclosing grammar boundary, not a decision about directive legality. */
export type CompilerDirectivePosition =
    | 'translation-unit'
    | 'module'
    | 'system'
    | 'problem'
    | 'body'
    | 'statement-list';

/** Switches may also occur inside a production, unlike structural directives. */
export type SwitchedCommentPosition = CompilerDirectivePosition | 'production';

/** Bounded syntax of one directive; argument tokens retain their lexical
 * locations. The terminator is the actual token, never a manufactured EOF.
 * Semicolon/newline belong to this frame and have been consumed. A subsequent
 * directive or EOF remains current in the main stream. For INCLUDE, the
 * consumed CompilerIncludeLine token owns the entire remainder including EOL.
 */
export interface CompilerDirectiveSyntax {
    readonly keyword: SourceValue<string>;
    readonly arguments: readonly Token[];
    readonly terminator: Token;
    readonly termination: 'semicolon' | 'newline' | 'next-directive' | 'eof' | 'include-line';
}

/** The prefix and its opaque physical line tail, separate from the PEARL AST. */
export interface SwitchedCommentSyntax {
    readonly prefix: SourceValue<string>;
    readonly identifier: SourceValue<string>;
    readonly payload: Location;
}

/** Synchronous dispatch at an explicit grammar boundary, after collecting just
 * this directive's syntax and before fetching any token after its terminator.
 * No access to the main parser or its lookahead is provided here. Future
 * source control (inactive branches, includes) is a separate responsibility.
 * A syntactically complete DEFINE is passed as the identical node retained
 * in the AST; malformed DEFINE frames have no definition.
 */
export interface ParserCompilerDirectives {
    /** Resolve only at committed parser positions, including production continuations. */
    processSwitchedComment?(syntax: SwitchedCommentSyntax, position: SwitchedCommentPosition): boolean;
    processDirective(
        directive: CompilerDirectiveSyntax,
        position: CompilerDirectivePosition,
        definition?: DefineDeclarationNode,
        include?: CompilerIncludeSyntax
    ): void;
}

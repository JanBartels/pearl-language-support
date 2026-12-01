// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { CompilerDirectivePosition, CompilerDirectiveSyntax } from '../parser/parserCompilerDirectives';
import type { CompilerConditionSyntax } from '../parser/preproc/compilerConditionParser';
import type { CompilerConditionResult } from './compilerConditionEvaluator';

/** No syntax or semantic evaluation in an already inactive enclosing branch. */
export type CompilerConditionalResult = CompilerConditionResult
    | { readonly kind: 'skipped'; readonly active: false };

/** One conditional occurrence in the compiler source. The original directive
 * frames retain both physical and lexical locations. No effective AST child.
 * Undefined finDirective denotes an unterminated block recovered at EOF.
 */
export interface CompilerConditionalBlock {
    readonly ifDirective: CompilerDirectiveSyntax;
    readonly position: CompilerDirectivePosition;
    readonly condition: CompilerConditionSyntax | undefined;
    readonly result: CompilerConditionalResult;
    readonly parentActive: boolean;
    readonly elseDirective: CompilerDirectiveSyntax | undefined;
    readonly finDirective: CompilerDirectiveSyntax | undefined;
}

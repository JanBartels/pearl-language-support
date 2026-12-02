// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { Location } from '../core/location';
import { SourceValue } from '../core/sourceValue';
import { TokenKind } from '../lexer/token';
import type { CompilerDirectiveSyntax } from '../parser/parserCompilerDirectives';
import { originalSourceFragments } from '../source/source';
import type { CompilerConditionalBlock, CompilerConditionalResult } from './compilerConditionalBlock';
import type { SwitchedComment, SwitchedCommentResult } from './switchedComment';

/** An executed directive frame, with independently addressable physical tokens.
 * The text describes the effective compiler input, not a re-evaluation. */
export interface CompilerControlSite {
    readonly keyword: string;
    readonly text: string;
    readonly anchors: readonly SourceValue<string>[];
}

export type CompilerControlMetadata = {
    readonly kind: 'conditional';
    readonly opening: CompilerControlSite;
    readonly elseDirective?: CompilerControlSite;
    readonly finDirective?: CompilerControlSite;
    readonly result: CompilerConditionalResult;
} | {
    readonly kind: 'switched-comment';
    readonly opening: CompilerControlSite;
    readonly result: SwitchedCommentResult;
};

/** Preserve exact lexical slices even for generated tokens. A generated
 * fragment points to the complete invocation, never an invented character
 * range inside it. Several tokens may therefore share one physical anchor. */
function controlAnchors(lexical: Location): SourceValue<string>[] {
    let offset = lexical.span.start;
    const anchors: SourceValue<string>[] = [];
    for (const fragment of originalSourceFragments(lexical)) {
        const start = offset;
        offset += fragment.text.length;
        const text = fragment.text.trim();
        if (!text || fragment.location.span.start === fragment.location.span.end) continue;
        const leading = fragment.text.length - fragment.text.trimStart().length;
        const slice = (location: Location): Location => ({source: location.source,
            span: {start: location.span.start + leading, end: location.span.start + leading + text.length}});
        anchors.push(new SourceValue(text, fragment.generated ? fragment.location : slice(fragment.location),
            slice({source: lexical.source, span: {start, end: offset}})));
    }
    return anchors;
}

/** A generated hover anchor is not an independently written symbol name. */
export function isDirectCompilerControlAnchor(anchor: SourceValue<string>): boolean {
    if (!anchor.lexicalLocation) return false;
    const fragments = originalSourceFragments(anchor.lexicalLocation);
    return fragments.length === 1 && !fragments[0]!.generated;
}

function site(directive: CompilerDirectiveSyntax): CompilerControlSite {
    const args = directive.arguments.filter(t => t.kind !== TokenKind.Comment && t.kind !== TokenKind.Newline);
    const locations = [directive.keyword.lexicalLocation!, ...args.map(t => t.location)];
    const anchors = locations.flatMap(controlAnchors);
    const text = [directive.keyword.value, ...args.map(t => t.location.source.getText(t.location.span).trim())].join(' ').trimEnd();
    return { keyword: directive.keyword.value, text, anchors };
}

/** Project only finished first-pass control records. Conditions stay outside
 * the effective AST; semantic bindings and reference indices remain separate. */
export function collectCompilerControlMetadata(blocks: readonly CompilerConditionalBlock[],
    switches: readonly SwitchedComment[]): readonly CompilerControlMetadata[] {
    return [
        ...blocks.map((block): CompilerControlMetadata => ({
            kind: 'conditional', opening: site(block.ifDirective), result: block.result,
            ...(block.elseDirective ? {elseDirective: site(block.elseDirective)} : {}),
            ...(block.finDirective ? {finDirective: site(block.finDirective)} : {})
        })),
        ...switches.map((comment): CompilerControlMetadata => {
            const anchors = controlAnchors(comment.syntax.prefix.lexicalLocation!);
            return { kind: 'switched-comment', result: comment.result,
                opening: { keyword: '!:', text: comment.syntax.prefix.value, anchors } };
        })
    ];
}

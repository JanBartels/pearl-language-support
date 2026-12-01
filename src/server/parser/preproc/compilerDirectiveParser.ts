// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserBase } from '../parserBase';
import { TokenKind } from '../../lexer/token';
import { SourceValue } from '../../core/sourceValue';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import type { CompilerDirectivePosition } from '../parserCompilerDirectives';
import { CompilerIncludeParser } from './compilerIncludeParser';
import { DefineDirectiveParser } from './defineDirectiveParser';
import type { DefineDeclarationNode } from '../../ast/preproc/defineDeclarationNode';

/** Called only by the surrounding grammar-list parser. */
export class CompilerDirectiveParser extends ParserBase {
    override parse(): never { throw new Error('Use CompilerDirectiveParser.process().'); }

    process(position: CompilerDirectivePosition, addDefinition: (node: DefineDeclarationNode) => void): boolean {
        if (this.tokenKind() === TokenKind.SwitchedCommentPrefix) {
            const prefix = this.tokenValue(this.current());
            const lexical = prefix.lexicalLocation!;
            const identifierLocation = { source: lexical.source,
                span: { start: lexical.span.start + 2, end: lexical.span.end } };
            const identifier = new SourceValue(prefix.value.slice(2), mapToOriginalLocation(identifierLocation), identifierLocation);
            let end = lexical.span.end;
            const text = lexical.source.text;
            while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
            const payload = { source: lexical.source, span: { start: lexical.span.end, end } };
            const enabled = this.context.compilerDirectives?.processSwitchedComment?.({ prefix, identifier, payload }, position);
            if (enabled) this.context.stream.enableSwitchedComment?.();
            this.next();
            return true;
        }
        const syntax = this.readCompilerDirective();
        if (!syntax) return false;
        let definition: DefineDeclarationNode | undefined;
        if (syntax.keyword.value === '#DEFINE') {
            definition = new DefineDirectiveParser(this.context, syntax).parse();
            if (definition) {
                addDefinition(definition);
                this.context.semanticEvents?.processNode(definition);
            }
        }
        const include = syntax.keyword.value === '#INCLUDE'
            ? new CompilerIncludeParser(this.problems).parse(syntax) : undefined;
        const receiver = this.context.compilerDirectives;
        if (receiver) receiver.processDirective(syntax, position, definition, include);
        else if (syntax.keyword.value !== '#DEFINE' && (syntax.keyword.value !== '#INCLUDE' || include)) {
            this.problems.error(syntax.keyword.location!, `Unsupported compiler directive '${syntax.keyword.value}'.`);
        }
        return true;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../parserDiagnosticCode';
import { ParserBase } from '../parserBase';
import type { CompilerDirectivePosition } from '../parserCompilerDirectives';
import { CompilerIncludeParser } from './compilerIncludeParser';
import { DefineDirectiveParser } from './defineDirectiveParser';
import type { DefineDeclarationNode } from '../../ast/preproc/defineDeclarationNode';

/** Called only by the surrounding grammar-list parser. */
export class CompilerDirectiveParser extends ParserBase {
    override parse(): never { throw new Error('Use CompilerDirectiveParser.process().'); }

    process(position: CompilerDirectivePosition, addDefinition: (node: DefineDeclarationNode) => void): boolean {
        if (this.processSwitchedComment(position)) return true;
        const syntax = this.readCompilerDirective();
        if (!syntax) return false;
        this.context.sourceSyntax?.directive(syntax);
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
            this.problems.error(syntax.keyword.location!, `Unsupported compiler directive '${syntax.keyword.value}'.`, { code: ParserDiagnosticCode.UnsupportedCompilerDirective });
        }
        return true;
    }
}

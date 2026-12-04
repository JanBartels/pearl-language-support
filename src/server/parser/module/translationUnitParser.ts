// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../parserDiagnosticCode';
import { ParserBase } from "../parserBase";
import { TranslationUnitNode } from "../../ast/module/translationUnitNode";
import { ModuleParser } from "./moduleParser";
import { CompilerControlParser } from "./compilerControlParser";
import { TokenKind } from '../../lexer/token';
import type { ModuleSettingNode } from '../../ast/module/moduleSettingNode';

import { CompilerDirectiveParser } from "../preproc/compilerDirectiveParser";

export class TranslationUnitParser extends ParserBase {

    parse(): TranslationUnitNode {

        const root = new TranslationUnitNode();
        const pending: ModuleSettingNode[] = [];
        const directives = new CompilerDirectiveParser(this.context);

        while (!this.eof()) {

            // Before MODULE/SHELLMODULE, compiler-option comments and their
            // optional semicolons belong to the translation-unit preamble.
            this.skipModulePreambleTrivia();
            if (this.eof()) break;
            if (directives.process('translation-unit', definition => root.addChild(definition))) continue;

            const compilerControl = this.captureSourceSyntax(() => new CompilerControlParser(this.context).parse());

            if (compilerControl) {
                root.addChild(compilerControl);
                pending.push(compilerControl);
                continue;
            }

            // CompilerControlParser may consume trailing trivia before EOF.
            if (this.eof()) break;

            if (this.isKeyword(["MODULE", "SHELLMODULE"])) {
                const module = this.captureSourceSyntax(() => new ModuleParser(this.context).parse(pending));
                if (module) {
                    root.addChild(module);
                    pending.length = 0;
                }
                continue;
            }

            this.recoverUnknownCompilerControl();
        }

        return root;
    }

    /**
     * An unknown preamble statement is one malformed compiler control, not a
     * series of independent unexpected tokens. Resume at its statement end,
     * or at the next module header if the semicolon is missing.
     */
    private recoverUnknownCompilerControl(): void {
        const token = this.current();
        const unknownControl = this.tokenKind(token) === TokenKind.Identifier;
        this.problems.error(
            this.location(token),
            unknownControl
                ? `Unknown compiler control '${this.tokenText(token)}'.`
                : `Unexpected token '${this.tokenText(token)}' before MODULE.`,
            { code: unknownControl
                ? ParserDiagnosticCode.UnknownCompilerControl
                : ParserDiagnosticCode.UnexpectedTokenBeforeModule }
        );
        this.synchronize([';', 'MODULE', 'SHELLMODULE']);
        this.acceptSemicolon();
    }

    /** Skip comment/newline trivia and optional semicolons in the module preamble. */
    private skipModulePreambleTrivia(): void {
        while (!this.eof()) {
            if (this.tokenKind() === TokenKind.Newline ||
                this.tokenKind() === TokenKind.Comment ||
                this.isOperator(';')) {
                this.next();
                continue;
            }
            break;
        }
    }

}
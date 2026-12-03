// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceValue } from '../../core/sourceValue';
import { CompilerModeNode } from '../../ast/module/compilerModeNode';
import { ParserBase } from '../parserBase';

/**
 * Parses the RTOS-UH module-global compiler mode statement:
 *
 *   MODE=<identifier>[,<identifier>...];
 *
 * The parser intentionally accepts the mode name syntactically without
 * interpreting it. Supported mode names and their effects belong to semantic
 * analysis, not to the grammar.
 */
export class CompilerModeParser extends ParserBase {
    override parse(): CompilerModeNode | undefined {
        this.skipTrivia();

        const keyword = this.acceptKeyword('MODE');
        if (!keyword) {
            return undefined;
        }

        if (!this.expectEquals("Expected '=' after MODE.")) {
            this.synchronize([';', 'MODULE', 'SHELLMODULE']);
            this.acceptSemicolon();
            return new CompilerModeNode(
                this.tokenValue(keyword),
                []
            );
        }

        const modes: SourceValue<string>[] = [];
        do {
            this.skipProductionTrivia();
            const modeToken = this.expectIdentifier('Expected a compiler mode.');
            if (!modeToken) {
                this.synchronize([';', 'MODULE', 'SHELLMODULE']);
                break;
            }
            modes.push(this.tokenValue(modeToken));
            this.skipProductionTrivia();
        } while (this.acceptComma());

        if (!this.expectSemicolon()) {
            this.synchronize([';', 'MODULE', 'SHELLMODULE']);
            this.acceptSemicolon();
        }

        return new CompilerModeNode(
            this.tokenValue(keyword),
            modes
        );
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserBase } from '../parserBase';
import { ParserContext } from '../parserContext';
import { SystemPartNode } from '../../ast/system/systemPartNode';
import { SystemDeclarationParser } from './declarations/systemDeclarationParser';

import { CompilerDirectiveParser } from "../preproc/compilerDirectiveParser";

export class SystemPartParser extends ParserBase {

    private readonly declarationParser: SystemDeclarationParser;

    constructor(context: ParserContext) {
        super(context);

        this.declarationParser = new SystemDeclarationParser(context);
    }

    parse(): SystemPartNode | undefined {

        this.skipTrivia();
        const systemKeyword = this.acceptKeyword("SYSTEM");
        if (!systemKeyword) {
            return undefined;
        }

        const node = new SystemPartNode(
            this.tokenValue( systemKeyword )
        );

        if (!this.expectSemicolon()) {
            this.synchronize([
                'PROBLEM',
                'MODEND'
            ]);
        }

        const directives = new CompilerDirectiveParser(this.context);
        while (!this.eof()) {

            this.skipTrivia();
            if (this.eof()) break;
            if (directives.process('system', definition => node.addChild(definition))) continue;

            if (this.isKeyword([
                'PROBLEM',
                'MODEND'
            ])) {
                break;
            }

            const declaration = this.captureSourceSyntax(() => this.declarationParser.parse());
            if (declaration) {
                node.addChild(declaration);
                this.context.semanticEvents?.processNode(declaration);
                continue;
            }

            if (directives.process('system', definition => node.addChild(definition))) continue;
            this.next();
        }

        return node;
    }
}

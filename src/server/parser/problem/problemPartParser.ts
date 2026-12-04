// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../parserDiagnosticCode';
import { ParserBase } from "../parserBase";

import { AstKind } from "../../ast/astKind";
import { ProblemPartNode } from "../../ast/problem/problemPartNode";

import { TypeDeclarationParser } from "./declarations/typeDeclarationParser";
import { DclDeclarationParser } from "./declarations/dclDeclarationParser";
import { SpcDeclarationParser } from "./specifications/spcDeclarationParser";
import { OperatorDeclarationParser } from "./declarations/operatorDeclarationParser";
import { ProblemNamedDeclarationParser } from "./declarations/problemNamedDeclarationParser";

import { CompilerDirectiveParser } from "../preproc/compilerDirectiveParser";

export class ProblemPartParser extends ParserBase {

    override parse(): ProblemPartNode | undefined {

        this.skipTrivia();

        const problemKeyword =
            this.acceptKeyword("PROBLEM");

        if (!problemKeyword) {
            return undefined;
        }

        const node = new ProblemPartNode(
            this.tokenValue(problemKeyword)
        );

        if (!this.expectSemicolon() && !this.isIdentifier()) {
            this.synchronize([
                "TYPE",
                "DCL",
                "DECLARE",
                "SPC",
                "SPECIFY",
                "MODEND"
            ]);
        }

        const directives = new CompilerDirectiveParser(this.context);
        while (!this.eof()) {

            this.skipTrivia();
            if (directives.process('problem', definition => node.addChild(definition))) continue;

            if (this.isKeyword("MODEND")) {
                break;
            }

            // The PROBLEM part permits empty statements. In particular, macro
            // expansions may leave a lone semicolon. No AST node is needed.
            if (this.acceptSemicolon()) {
                continue;
            }

            const typeDeclaration =
                this.captureSourceSyntax(() => new TypeDeclarationParser(this.context).parse());

            if (typeDeclaration) {
                node.addChild(typeDeclaration);
                this.context.semanticEvents?.processNode(typeDeclaration);
                continue;
            }

            const dclDeclaration =
                this.captureSourceSyntax(() => new DclDeclarationParser(this.context).parse());

            if (dclDeclaration) {
                node.addChild(dclDeclaration);
                this.context.semanticEvents?.processNode(dclDeclaration);
                continue;
            }

            const spcDeclaration =
                this.captureSourceSyntax(() => new SpcDeclarationParser(this.context).parse());

            if (spcDeclaration) {
                node.addChild(spcDeclaration);
                this.context.semanticEvents?.processNode(spcDeclaration);
                continue;
            }

            const operator = this.captureSourceSyntax(() => new OperatorDeclarationParser(this.context).parse());
            if (operator) {
                node.addChild(operator);
                continue;
            }

            if (this.isIdentifier()) {
                const namedDeclaration =
                    this.captureSourceSyntax(() => new ProblemNamedDeclarationParser(this.context).parse());

                if (namedDeclaration) {
                    node.addChild(namedDeclaration);
                    if (namedDeclaration.kind === AstKind.FormatDeclaration) {
                        this.context.semanticEvents?.processNode(namedDeclaration);
                    }
                }

                continue;
            }

            this.problems.error(
                this.location(),
                `Unsupported PROBLEM declaration '${this.tokenText()}'.`,
                { code: ParserDiagnosticCode.UnsupportedProblemDeclaration }
            );

            /*
             * Weitere PROBLEM-Produktionen sind noch nicht
             * implementiert.
             *
             * Nicht tokenweise nach bekannten Produktionen suchen,
             * da sonst beispielsweise TYPE oder DCL innerhalb einer
             * noch nicht geparsten TASK oder PROC fälschlich als
             * Deklaration auf Modulebene erkannt werden könnten.
             */
            // Dispatch directives reached by recovery, but preserve the
            // conservative synchronization target for unknown productions.
            do {
                this.synchronize(["MODEND"]);
            } while (directives.process('problem', definition => node.addChild(definition)));
            break;
        }

        return node;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { SpcDeclarationNode } from "../../../ast/problem/specifications/spcDeclarationNode";
import { SpcDeclarationSentenceNode } from "../../../ast/problem/specifications/spcDeclarationSentenceNode";
import { ParserBase } from "../../parserBase";
import { SpcDeclarationSentenceParser } from "./spcDeclarationSentenceParser";

export class SpcDeclarationParser extends ParserBase {

    override parse(): SpcDeclarationNode | undefined {
        this.skipTrivia();

        const keyword = this.acceptKeyword([
            "SPC",
            "SPECIFY"
        ]);

        if (!keyword) {
            return undefined;
        }

        const specifications: SpcDeclarationSentenceNode[] = [];
        const firstCheckpoint = this.problemCheckpoint();
        const first = new SpcDeclarationSentenceParser(
            this.context
        ).parse();

        if (!first) {
            if (!this.hasProblemsSince(firstCheckpoint)) {
                this.problems.error(
                    this.location(),
                    "Expected a specification after SPC.",
                    { code: ParserDiagnosticCode.ExpectedSpecification }
                );
            }

            this.synchronize([
                ";",
                "BEGIN",
                "FOR",
                "FROM",
                "BY",
                "TO",
                "WHILE",
                "REPEAT",
                "END",
                "MODEND"
            ]);
        } else {
            specifications.push(first);

            while (this.acceptComma()) {
                const checkpoint = this.problemCheckpoint();
                const specification = new SpcDeclarationSentenceParser(
                    this.context
                ).parse();

                if (!specification) {
                    if (!this.hasProblemsSince(checkpoint)) {
                        this.problems.error(
                            this.location(),
                            "Expected a specification after ','.",
                            { code: ParserDiagnosticCode.ExpectedSpecification }
                        );
                    }

                    this.synchronize([
                        ";",
                        "BEGIN",
                        "FOR",
                        "FROM",
                        "BY",
                        "TO",
                        "WHILE",
                        "REPEAT",
                        "END",
                        "MODEND"
                    ]);

                    break;
                }

                specifications.push(specification);
            }
        }

        if (!this.expectSemicolon()) {
            specifications.length = 0;

            if (!this.isIdentifier()) {
                this.synchronize([
                    ";",
                    "TYPE",
                    "DCL",
                    "DECLARE",
                    "SPC",
                    "SPECIFY",
                    "BEGIN",
                    "FOR",
                    "FROM",
                    "BY",
                    "TO",
                    "WHILE",
                    "REPEAT",
                    "END",
                    "MODEND"
                ]);
            }

            this.acceptSemicolon();
        }

        return new SpcDeclarationNode(
            this.tokenValue(keyword),
            specifications
        );
    }
}

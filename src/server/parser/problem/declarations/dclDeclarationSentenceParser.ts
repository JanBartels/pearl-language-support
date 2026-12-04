// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { ParserBase } from "../../parserBase";
import { AstKind } from "../../../ast/astKind";

import { DclDeclarationSentenceNode } from "../../../ast/problem/declarations/dclDeclarationSentenceNode";

import { DimensionAttributeParser } from "../dimensions/dimensionAttributeParser";
import { OneIdentifierOrListParser } from "../identifiers/oneIdentifierOrListParser";

import { DclAttributeParser } from "./dclAttributeParser";

export class DclDeclarationSentenceParser extends ParserBase {

    override parse(): DclDeclarationSentenceNode | undefined {
        this.skipProductionTrivia();

        const identifiers = new OneIdentifierOrListParser(
            this.context
        ).parse();

        if (!identifiers) {
            return undefined;
        }

        const dimensionLocation = this.location();
        let dimension = new DimensionAttributeParser(
            this.context
        ).parse();

        const checkpoint = this.problemCheckpoint();
        const attribute = new DclAttributeParser(
            this.context
        ).parse();

        if (!attribute) {
            if (!this.hasProblemsSince(checkpoint)) {
                this.problems.error(
                    this.location(),
                    "Expected a declaration attribute.",
                    { code: ParserDiagnosticCode.ExpectedDeclarationAttribute }
                );
            }

            this.synchronize([
                ",",
                ";"
            ]);

            return undefined;
        }

        if (dimension && attribute.kind === AstKind.DclDationAttribute) {
            this.problems.error(
                dimensionLocation,
                'Arrays of DATION objects are not allowed.',
                { code: ParserDiagnosticCode.DationArrayNotAllowed }
            );
            dimension = undefined;
        }

        return new DclDeclarationSentenceNode(
            identifiers,
            dimension,
            attribute
        );
    }
}

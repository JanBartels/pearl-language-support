// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { ParserBase } from "../../parserBase";

import { ProblemDataAttributeNode } from "../../../ast/problem/declarations/problemDataAttributeNode";

import { ProblemDataTypeParser } from "../types/problemDataTypeParser";
import { GlobalAttributeParser } from "./globalAttributeParser";
import { InitializationAttributeParser } from "./initializationAttributeParser";

export class ProblemDataAttributeParser extends ParserBase {

    override parse(): ProblemDataAttributeNode | undefined {
        this.skipProductionTrivia();

        const invToken = this.acceptKeyword("INV");
        const type = new ProblemDataTypeParser(
            this.context
        ).parse();

        if (!type) {
            if (!invToken) {
                return undefined;
            }

            this.problems.error(
                this.location(),
                "Expected a data type after INV.",
                { code: ParserDiagnosticCode.ExpectedDataType }
            );

            this.synchronizeProblemDataAttribute();
            return undefined;
        }

        const global = new GlobalAttributeParser(
            this.context
        ).parse();

        const initialization = new InitializationAttributeParser(
            this.context
        ).parse();

        this.skipProductionTrivia();

        if (initialization && this.isKeyword("GLOBAL")) {
            this.problems.error(
                this.location(),
                "The GLOBAL attribute must precede INIT.",
                { code: ParserDiagnosticCode.GlobalAfterInit }
            );

            new GlobalAttributeParser(
                this.context
            ).parse();

            this.synchronizeProblemDataAttribute();
            return undefined;
        }

        return new ProblemDataAttributeNode(
            invToken
                ? this.tokenValue(invToken)
                : undefined,
            type,
            global,
            initialization
        );
    }

    private synchronizeProblemDataAttribute(): void {
        this.synchronize([
            ",",
            ";",
            "TYPE",
            "DCL",
            "DECLARE",
            "SPC",
            "SPECIFY",
            "MODEND"
        ]);
    }
}

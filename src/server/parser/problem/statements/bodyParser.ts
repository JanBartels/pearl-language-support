// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../../parserDiagnosticCode';
import { AstNode } from "../../../ast/astNode";
import { ParserBase } from "../../parserBase";
import { DeclarationListParser } from "./declarationListParser";
import { StatementParser } from "./statementParser";

/** Common declaration-prefix / statement-sequence grammar, without its delimiters. */
import { CompilerDirectiveParser } from "../../preproc/compilerDirectiveParser";

export class BodyParser extends ParserBase {

    override parse(): AstNode | undefined {
        throw new Error("Use BodyParser.parseBody() or parseStatements().");
    }

    parseBody(): AstNode[] {
        return this.readStatements(["END", "MODEND"], true);
    }

    /** THEN/ELSE and ALT/OUT contain statements, not declarations or new scopes. */
    parseStatements(terminators: readonly string[]): AstNode[] {
        return this.readStatements(["END", "MODEND", ...terminators], false);
    }

    private readStatements(terminators: readonly string[], allowDeclarations: boolean): AstNode[] {
        const nodes: AstNode[] = [];
        const declarations = new DeclarationListParser(this.context);
        const directives = new CompilerDirectiveParser(this.context);
        let statementsStarted = false;

        while (!this.eof()) {
            this.skipTrivia();
            if (this.eof() || this.isKeyword(terminators)) {
                break;
            }

            if (directives.process(allowDeclarations ? 'body' : 'statement-list', definition => nodes.push(definition))) continue;

            // An empty statement in the declaration prefix does not start the
            // executable section. UH-PEARL accepts this, but warn about the
            // surplus semicolon rather than reporting later declarations as
            // misplaced. Preserve the EmptyStatement AST node for navigation.
            if (allowDeclarations && !statementsStarted && this.isOperator(';')) {
                const location = this.location();
                const empty = new StatementParser(this.context).parse();
                if (empty) nodes.push(empty);
                this.problems.warning(location,
                    'Superfluous semicolon before the statements.',
                    { code: ParserDiagnosticCode.SuperfluousSemicolon });
                continue;
            }

            if (declarations.isDeclarationStart()) {
                if (!allowDeclarations) {
                    this.problems.error(this.location(),
                        "Declarations inside IF/CASE branches require BEGIN ... END.",
                        { code: ParserDiagnosticCode.DeclarationInConditionalBranch });
                } else if (statementsStarted) {
                    this.problems.error(this.location(),
                        "Declarations must precede statements in this body.",
                        { code: ParserDiagnosticCode.DeclarationAfterStatement });
                }

                const declaration = declarations.parse();
                // Invalid branch declarations must not enter the semantic declaration index.
                // Notify only for declarations which actually remain in the AST.
                if (declaration && allowDeclarations) {
                    nodes.push(declaration);
                    this.context.semanticEvents?.processNode(declaration);
                }
                continue;
            }

            statementsStarted = true;
            const statement = new StatementParser(this.context).parse();
            if (statement) {
                nodes.push(statement);
            }
            // StatementParser must advance even when it finds an unsupported statement.
        }

        return nodes;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../parserDiagnosticCode';
import { SourceValue } from '../../core/sourceValue';
import { ParserBase } from '../parserBase';
import { ModuleNode } from '../../ast/module/moduleNode';
import type { ModuleSettingNode } from '../../ast/module/moduleSettingNode';
import { ShellCommandParser } from './shellCommandParser';
import { SystemPartParser } from '../system/systemPartParser';
import { ProblemPartParser } from '../problem/problemPartParser';

import { CompilerDirectiveParser } from "../preproc/compilerDirectiveParser";

export class ModuleParser extends ParserBase {

    parse(settings: readonly ModuleSettingNode[] = []): ModuleNode | undefined {

        this.skipTrivia();

        const moduleKeyword =
            this.expectKeyword(["MODULE", "SHELLMODULE"]);
        if (!moduleKeyword) {
            return undefined;
        }

        this.skipTrivia();

        const identifier = this.expectIdentifier();

        const name = identifier
            ? this.tokenValue(identifier)
            : SourceValue.synthetic("<error>");

        if (!identifier) {
            this.synchronize([";"]);
        }

        this.expectSemicolon();

        const module = new ModuleNode(
            this.tokenValue(moduleKeyword),
            name
        );

        this.context.semanticEvents?.enterModule(module.keyword, settings);
        const directives = new CompilerDirectiveParser(this.context);

        //
        // Optional shell command section
        //
        if (module.isShellModule()) {

            while (true) {

                this.skipTrivia();
                if (directives.process('module', definition => module.addHeaderChild(definition))) continue;

                const command =
                    this.captureSourceSyntax(() => new ShellCommandParser(this.context).parse());

                if (!command) {
                    break;
                }

                module.addHeaderChild(command);
            }

        } else {

            while (true) {

                this.skipTrivia();
                if (directives.process('module', definition => module.addHeaderChild(definition))) continue;

                const command =
                    this.captureSourceSyntax(() => new ShellCommandParser(this.context).parse());

                if (!command) {
                    break;
                }

                this.problems.error(
                    command.procedureName.location!,
                    "Shell command declarations are only permitted in SHELLMODULE.",
                    { code: ParserDiagnosticCode.ShellCommandOutsideShellmodule }
                );
            }
        }
        do {
            this.synchronize(["SYSTEM", "PROBLEM", "MODEND"]);
        } while (directives.process('module', definition => module.addHeaderChild(definition)));

        const system = new SystemPartParser(this.context).parse();
        if (system) {
            module.systemPart = system;
            module.adopt(system);
        }

        const problem = new ProblemPartParser(this.context).parse();
        if (problem) {
            module.problemPart = problem;
            module.adopt(problem);
        }

        this.skipTrivia();

        const modend = this.expectKeyword("MODEND");
        if (!modend) {
            this.context.semanticEvents?.leaveScope(module);
            return module;      // Kein sinnvoller Sync-Point mehr.
        }

        module.modendKeyword = this.tokenValue(modend);

        this.skipTrivia();

        const debug = this.acceptIdentifier();

        if (debug) {

            if (this.tokenText(debug) === "DEBUG") {

                module.debugKeyword =
                    this.tokenValue(debug);

            } else {

                this.problems.error(
                    this.location(debug),
                    "Expected DEBUG or ';' after MODEND.",
                    { code: ParserDiagnosticCode.ExpectedModendTerminator }
                );
            }
        }

        this.expectSemicolon();

        this.context.semanticEvents?.leaveScope(module);
        return module;
    }
}

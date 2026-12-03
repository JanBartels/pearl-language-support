// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { CompilerModeNode } from '../../ast/module/compilerModeNode';
import { AstLookupResult } from '../../ast/astLookupResult';
import { DocumentationProvider } from '../documentationProvider';

export class CompilerModeDocumentationProvider
    extends DocumentationProvider<CompilerModeNode> {

    override getDocumentation(
        node: CompilerModeNode,
        lookup: AstLookupResult
    ): string | undefined {
        if (lookup.element === node.keyword) {
            return '# MODE — module compiler mode\n\n'
                + 'Syntax: `MODE=<Name>[,<Name>...];` before `MODULE`.\n\n'
                + '**Available modes:** `CLOCK50`, `FULLCC`, `NOLSTOP`, `PAD`, `NOPAD` and '
                + '`DEBUG`.\n\n'
                + 'Use `MODEND DEBUG;` with `MODE=DEBUG;`. '
                + 'Multiple `MODE` statements are allowed; `PAD` and `NOPAD` take effect in source order.';
        }

        const mode = node.modes.find(mode => lookup.element === mode);
        if (!mode) return undefined;

        switch (mode.value) {
            case 'DEBUG':
                return '# DEBUG\n\n'
                    + 'Requests debug information. '
                    + 'Terminate the module with `MODEND DEBUG;` '
                    + 'to append the debug information to the generated code.';

            case 'CLOCK50':
                return '# CLOCK50\n\n'
                    + 'Uses a time resolution of '
                    + '50 µs instead of 1 ms for CLOCK and DURATION.';

            case 'FULLCC':
                return '# FULLCC\n\n'
                    + 'Enables full comparison of CHAR values of different lengths. '
                    + 'The shorter value is padded with spaces '
                    + 'to the length of the longer value.';

            case 'NOLSTOP':
                return '# NOLSTOP\n\n'
                    + 'Uses faster line marking when `/*+M*/` is enabled. '
                    + 'This reduces runtime overhead, '
                    + 'but disables stopping at individual lines during tracing.';

            case 'PAD':
                return '# PAD\n\n'
                    + 'Enables additional padding within structures. '
                    + 'FLOAT and STRUCT components are aligned to '
                    + 'relative offsets divisible by four.';

            case 'NOPAD':
                return '# NOPAD\n\n'
                    + 'Disables additional padding within structures. '
                    + 'The general alignment of FLOAT and STRUCT objects to '
                    + 'addresses divisible by four is unaffected.';

            default:
                return '# Unknown compiler mode\n\n`MODE=' + mode.value + ';`';
        }
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceOffset } from '../core/sourceOffset';
import type { CompilerControlMetadata } from './compilerControlMetadata';

export interface CompilerControlLookupResult {
    readonly control: CompilerControlMetadata;
    readonly directive: 'opening' | 'else' | 'fin';
}

export class CompilerControlLookup {
    static lookup(controls: readonly CompilerControlMetadata[], position: SourceOffset): CompilerControlLookupResult | undefined {
        let match: CompilerControlLookupResult | undefined;
        for (const control of controls) {
            const sites = [
                { site: control.opening, directive: 'opening' as const },
                ...(control.kind === 'conditional' ? [
                    { site: control.elseDirective, directive: 'else' as const },
                    { site: control.finDirective, directive: 'fin' as const }
                ] : [])
            ];
            for (const {site, directive} of sites) {
                if (!site?.anchors.some(anchor => anchor.contains(position))) continue;
                if (match) return undefined; // no arbitrary result for repeated occurrences
                match = { control, directive };
            }
        }
        return match;
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { SourceValue } from '../core/sourceValue';
import { ScopeKind } from './scope';
import { SemanticConstantKind, type FixedConstantValue } from './semanticConstantValue';
import { SemanticTypeKind } from './semanticType';
import type { DataObjectSymbol } from './symbol';
import { SymbolKind } from './symbolKind';

export type CompilerFamily = 'powerpc' | '68k';

/** UH handbook 5.1.1: the compiler family is known before P= is evaluated.
 * Existence of P_PPC/P_68K is documented; FIXED(15) and 1 are provisional
 * pending targeted original-compiler probes. The other name is absent.
 */
export function compilerFamilyConstant(family: CompilerFamily): {
    readonly symbol: DataObjectSymbol;
    readonly value: FixedConstantValue;
} {
    const name = SourceValue.synthetic(family === 'powerpc' ? 'P_PPC' : 'P_68K');
    return {
        symbol: {
            kind: SymbolKind.DataObject, name, global: undefined,
            declarationScope: ScopeKind.TranslationUnit,
            assignmentProtected: true,
            type: { kind: SemanticTypeKind.Fixed, precision: 15 }
        },
        value: { kind: SemanticConstantKind.Fixed, value: 1n }
    };
}

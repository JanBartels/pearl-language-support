// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { MacroReference } from '../preproc/macroReference';
import { pearlCode } from './markdownUtils';

/** Preserve the original macro replacement text, without translation. */
export class MacroDocumentationProvider {
    static getDocumentation(macro: MacroReference): string {
        const {name, replacement} = macro.definition;
        return '# Macro\n\n' + pearlCode(`#define ${name}${replacement === null ? '' : ' ' + replacement}`);
    }
}

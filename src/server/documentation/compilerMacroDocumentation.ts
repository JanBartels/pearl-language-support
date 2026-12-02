// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceOffset } from '../core/sourceOffset';
import { CompilerControlLookup } from '../preproc/compilerControlLookup';
import type { AnalysisResult } from '../validation/analysisResult';
import { CompilerControlDocumentationProvider } from './compilerControlDocumentationProvider';
import { appendIncludeOriginDocumentation } from './includeOriginDocumentation';
import { MacroDocumentationProvider } from './macroDocumentationProvider';

/** A physical macro invocation can also participate in compiler control.
 * Preserve the macro documentation, then add the unique effective result.
 * Neither lookup evaluates anything or invents an editor token. */
export function compilerMacroDocumentation(result: AnalysisResult, position: SourceOffset,
    repeatedInclude: boolean): string | undefined {
    const control = CompilerControlLookup.lookup(result.rootAnalysis.compilerControls, position);
    // Exact physical identity is available for selected repeated executions.
    // Without it, keep the previous fail-closed macro behavior.
    const macro = !repeatedInclude || position.occurrenceSource ? result.lookupMacro(position) : undefined;
    const macroDocumentation = macro && appendIncludeOriginDocumentation(
        MacroDocumentationProvider.getDocumentation(macro), macro.definition.location,
        position.uri, result.rootAnalysis.source.uri);
    const controlDocumentation = control && CompilerControlDocumentationProvider.getDocumentation(control);
    return [macroDocumentation, controlDocumentation].filter(Boolean).join('\n\n---\n\n') || undefined;
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { SourceOffset } from '../core/sourceOffset';
import { lookupIncludeTarget } from '../preproc/includeOccurrence';
import { filePathFromUri } from '../utility/uriUtils';
import type { AnalysisResult } from '../validation/analysisResult';
import { appendCodeField } from './markdownUtils';

/** Describe only an actual, uniquely identified include execution.
 * Use the same physical site lookup as Go to Definition, without resolving
 * the path again or assuming which execution of a header is selected. */
export class IncludeDocumentationProvider {
    static getDocumentation(result: AnalysisResult, position: SourceOffset,
        parentId?: string): string | undefined {
        const unitUri = result.rootAnalysis.source.uri;
        const occurrence = lookupIncludeTarget(result.includeOccurrences, unitUri,
            position.uri, position.offset, position.uri === unitUri ? undefined : parentId);
        if (!occurrence) return undefined;
        return appendCodeField('# INCLUDE\n\nIncludes the contents of a source file at this position.',
            'Included file', filePathFromUri(occurrence.sourceUri));
    }
}

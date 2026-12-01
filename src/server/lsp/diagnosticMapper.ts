// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import {
  Diagnostic,
  DiagnosticSeverity,
  DiagnosticTag
} from 'vscode-languageserver/node';

import { Problem } from '../core/problem';
import { ProblemTag } from '../core/problemTag';
import { mapToOriginalLocation } from '../core/sourceOffset';
import type { Location } from '../core/location';
import { ProblemCollection } from '../core/problemCollection';
import { Severity } from '../core/severity';
import { DocumentRegistry } from '../utility/documentRegistry';
import { TextDocument } from 'vscode-languageserver-textdocument';

/** Internal metadata; the publisher strips it before sending diagnostics to VS Code. */
export type MappedDiagnostic = Diagnostic & { readonly includeOccurrenceId?: string };

export function mapDiagnostics(
  problems: ProblemCollection,
  registry: DocumentRegistry
): Map<string, MappedDiagnostic[]> {

  const result = new Map<string, MappedDiagnostic[]>();

  for (const problem of problems.toArray()) {

    // Lexer, preprocessor and parser diagnostics can originate from a
    // MacroSource. Resolve the complete source chain before using offsets
    // together with the editor document URI.
    const location = mapToOriginalLocation(problem.location);
    const uri = location.source.uri;
    const document = registry.get(uri);
    if (!document) {
        // interner Fehler
        continue;
    }

    let diagnostics = result.get(uri);

    if (!diagnostics) {
      diagnostics = [];
      result.set(uri, diagnostics);
    }

    diagnostics.push(
      mapDiagnostic(problem, location, document, registry)
    );
  }

  return result;
}

function mapDiagnostic(
  problem: Problem,
  location: Location,
  document: TextDocument,
  registry: DocumentRegistry
): MappedDiagnostic {

  const span = location.span;

  const start = document.positionAt(span.start);
  const end = document.positionAt(span.end);

  const relatedInformation = problem.relatedLocations?.flatMap(related => {
    const at = mapToOriginalLocation(related.location);
    const doc = registry.get(at.source.uri);
    if (!doc) return [];
    return [{ location: { uri: at.source.uri, range: {
      start: doc.positionAt(at.span.start), end: doc.positionAt(at.span.end)
    } }, message: related.message }];
  });

  return {
    range: { start, end },
    ...(relatedInformation?.length && { relatedInformation }),
    message: problem.message,
    severity: mapSeverity(problem.severity),
    source: 'pearl',
    ...(problem.code !== undefined && { code: problem.code }),
    ...(problem.tags?.length && { tags: problem.tags.map(mapTag) }),
    ...(problem.includeOccurrenceId !== undefined && {
      includeOccurrenceId: problem.includeOccurrenceId
    })
  };
}

function mapTag(tag: ProblemTag): DiagnosticTag {
  switch (tag) {
    case ProblemTag.Unnecessary:
      return DiagnosticTag.Unnecessary;
  }
  return assertNever(tag);
}

function mapSeverity(severity: Severity): DiagnosticSeverity {
  switch (severity) {
    case Severity.Error:
      return DiagnosticSeverity.Error;
    case Severity.Warning:
      return DiagnosticSeverity.Warning;
    case Severity.Info:
      return DiagnosticSeverity.Information;
    case Severity.Hint:
      return DiagnosticSeverity.Hint;
  }

  return assertNever(severity);  
}

function assertNever(x: never): never {
  throw new Error(`Unhandled severity: ${x}`);
}


// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { IncludeSourceResolver } from './includeSourceResolver';
import { MacroTable } from './macroTable';
import { ConditionalStack } from './conditionalStack';
import { PreprocessorConditionalBlockStack } from './preprocessorConditionalBlockStack';
import type { MacroDefinition } from './macroDefinition';
import type { Location } from '../core/location';
import type { CommentToken } from '../lexer/token';
import type { IncludeOccurrence } from './includeOccurrence';

export class PreprocessorContext {

  /** Definitions seen during this preprocessing run, including redefinitions
   * and definitions that are subsequently removed by #undef. The identity of
   * each entry is shared with MacroReference.definition. */
  readonly macroDefinitions: MacroDefinition[] = [];

  /** Block comments in the active, preprocessed token stream, including
   * nested includes and macro expansions, with their original Source identity.
   * The AST deliberately does not own these documentation comments. */
  readonly activeBlockComments: CommentToken[] = [];

  /** Original comment tokens and executed external directive frames, before compiler activity. */
  readonly physicalComments: CommentToken[] = [];
  readonly directiveLocations: Location[] = [];

  /** Active include source URIs in this particular preprocessor run. */
  readonly includedSourceUris = new Set<string>();

  /** All attempted #include paths, including currently missing files.
   * Keep missing paths watched so recreating a removed header triggers a new analysis.
   * These are filesystem dependencies, not semantic include contexts. */
  readonly watchedIncludeUris = new Set<string>();

  /** Every executed include, not deduplicated by physical URI. */
  readonly includeOccurrences: IncludeOccurrence[] = [];

  constructor(

    /**
     * Nur lesender Zugriff auf Include-Quelltexte.
     */
    readonly includeSourceResolver: IncludeSourceResolver,

    /**
     * Aktueller Makrozustand.
     */
    readonly macroTable: MacroTable,

    /**
     * Aktueller Makrozustand.
     */
    readonly conditionals: ConditionalStack,
    
    /**
     * Aktueller Stack für Präprozessordirektiven #ifdef/#ifndef, #else, #endif.
     */
    readonly conditionalBlocks: PreprocessorConditionalBlockStack
  ) {}

}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { CompilerFamily } from '../semantic/compilerConstants';

export type TraceServerMode = 'off' | 'messages' | 'verbose';

export interface PearlSettings {
  maxNumberOfProblems: number;
  traceServer: TraceServerMode;
  /** Compiler executable family, independent of P= in the source. */
  compilerFamily?: CompilerFamily;
  /**
   * Vordefinierte Präprozessor-Makros.
   *
   * key   = Makroname
   * value = Ersetzungstext
   *         "" bedeutet Makro ohne Ersetzungstext (#define NAME)
   */
  macros: Record<string, string>;
}

// Default settings (fallback if client does not support workspace/configuration)
export const defaultSettings: PearlSettings = {
  maxNumberOfProblems: 100,
  traceServer: 'off',
  compilerFamily: 'powerpc',
  macros: {}
}

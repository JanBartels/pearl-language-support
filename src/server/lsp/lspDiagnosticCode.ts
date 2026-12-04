// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

/** Presentation/configuration diagnostics, never compiler problems. */
export enum LspDiagnosticCode {
    InvalidSuppressionDirective = 'lsp.invalid-suppression-directive',
    UnknownSuppressionCode = 'lsp.unknown-suppression-code',
    MissingSuppressionTarget = 'lsp.missing-suppression-target',
    UnmatchedSuppressionEnable = 'lsp.unmatched-suppression-enable'
}

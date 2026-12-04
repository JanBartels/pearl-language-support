// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

/** Separate registration keeps presentation-only changes out of compiler invalidation. */
export const diagnosticSuppressionConfigurationSection = 'pearl.diagnostics.disable';
export const disableUnusedSymbolConfigurationSection = 'pearl.diagnostics.disableUnusedSymbol';
export const disableCharTruncationConfigurationSection = 'pearl.diagnostics.disableCharTruncation';
export const diagnosticSuppressionConfigurationSections: readonly string[] = [
    diagnosticSuppressionConfigurationSection, disableUnusedSymbolConfigurationSection,
    disableCharTruncationConfigurationSection
];
export const diagnosticSuppressionConfigurationChanged = 'pearl/diagnosticSuppressionConfigurationChanged';

export function isDiagnosticSuppressionConfigurationOnly(sections: readonly string[] | undefined): boolean {
    return !!sections?.length && sections.every(section =>
        diagnosticSuppressionConfigurationSections.includes(section));
}

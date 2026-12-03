// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

/** Shared wording for external and internal evaluated conditions. */
export function conditionalEvaluationDocumentation(satisfied: boolean): string {
    return satisfied ? 'Condition satisfied.' : 'Condition not satisfied.';
}

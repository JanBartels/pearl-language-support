// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

/**
 * RTOS-UH shell-command ABI: the BIT(1) return value reports whether the
 * command succeeded.  See RTOS-UH, section 3.3, figure 3.3 (page 71).
 *
 * This is documentation for SHELLMODULE entry points, not the semantics of
 * ordinary procedures returning BIT(1).
 */
export const shellProcedureReturnStatusDocumentation =
    "**Shell return status (`BIT(1)`):** `'1'B` indicates success, "
    + "`'0'B` indicates failure. The shell uses the status "
    + "for `WAIT` and subsequent commands chained with `--`.";

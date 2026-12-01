// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { CompilerModeNode } from './compilerModeNode';
import type { ProcessorSettingNode } from './processorSettingNode';
import type { ModuleSizeSettingNode } from './moduleSizeSettingNode';
import type { SetLineSettingNode } from './setLineSettingNode';
import type { MaxErrorSettingNode } from './maxErrorSettingNode';

export type ModuleSettingNode = CompilerModeNode | ProcessorSettingNode | ModuleSizeSettingNode
    | SetLineSettingNode | MaxErrorSettingNode;

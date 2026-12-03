// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { DocumentationProvider } from '../../documentationProvider';
import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { TaskingStatementNode } from '../../../ast/problem/statements/taskingStatementNode';
import type { TaskingInterruptStartNode } from '../../../ast/problem/statements/taskingInterruptStartNode';
import type { TaskingTimeClauseNode } from '../../../ast/problem/statements/taskingTimeClauseNode';
import type { TaskingFrequencyNode } from '../../../ast/problem/statements/taskingFrequencyNode';
import type { TaskingFrequencyLimitNode } from '../../../ast/problem/statements/taskingFrequencyLimitNode';

/** Documents exactly the SourceValue owned by each tasking AST node.
 * NameExpression children retain their usual symbol/type hover providers.
 */
const operations: Record<string, string> = {
    ACTIVATE: 'Activates a task immediately or according to a specified start condition. A task name is required.',
    TERMINATE: 'Terminates the specified task, or the current task if no name is given.',
    SUSPEND: 'Suspends the specified task, or the current task if no name is given.',
    CONTINUE: 'Continues the specified task, or the current task if no name is given. A simple start condition is optional; PRIO is not allowed.',
    RESUME: 'Suspends the current task until the specified AT, AFTER or WHEN condition is met.',
    PREVENT: 'Cancels the schedule of the specified task, or the current task if no name is given.'
};

export class TaskingStatementDocumentationProvider extends DocumentationProvider<TaskingStatementNode> {
    override getDocumentation(node: TaskingStatementNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.keyword) {
            const operation = node.keyword.value;
            const description = operations[operation];
            return description ? `# ${operation}\n\n${description}` : undefined;
        }
        if (lookup.element === node.priorityKeyword) {
            return '# PRIO\n\nOptional priority for ACTIVATE only. Requires a constant FIXED expression (1 to 32767), such as an INV FIXED constant.';
        }
        return undefined;
    }
}

export class TaskingInterruptStartDocumentationProvider extends DocumentationProvider<TaskingInterruptStartNode> {
    override getDocumentation(node: TaskingInterruptStartNode, lookup: AstLookupResult): string | undefined {
        return lookup.element === node.keyword
            ? '# WHEN\n\nSchedules execution on an interrupt. Requires an INTERRUPT name. RTOS-UH does not permit combining WHEN with time-based start conditions.'
            : undefined;
    }
}

export class TaskingTimeClauseDocumentationProvider extends DocumentationProvider<TaskingTimeClauseNode> {
    override getDocumentation(node: TaskingTimeClauseNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element !== node.keyword) return undefined;
        if (node.keyword.value === 'AT') {
            return '# AT\n\nSchedules execution at the time specified by a CLOCK expression.';
        }
        if (node.keyword.value === 'AFTER') {
            return '# AFTER\n\nSchedules execution after a non-negative DURATION. `0 SEC` denotes the next timer tick.';
        }
        return undefined;
    }
}

export class TaskingFrequencyDocumentationProvider extends DocumentationProvider<TaskingFrequencyNode> {
    override getDocumentation(node: TaskingFrequencyNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element !== node.keyword
            || (node.keyword.value !== 'ALL' && node.keyword.value !== 'EVERY')) {
            return undefined;
        }
        return `# ${node.keyword.value}\n\nSchedules repeated execution at intervals specified by a non-negative DURATION. UNTIL or DURING can limit the schedule.`;
    }
}

export class TaskingFrequencyLimitDocumentationProvider extends DocumentationProvider<TaskingFrequencyLimitNode> {
    override getDocumentation(node: TaskingFrequencyLimitNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element !== node.keyword) return undefined;
        if (node.keyword.value === 'UNTIL') {
            return '# UNTIL\n\nLimits repeated execution to the time specified by a CLOCK expression. Only with ALL or EVERY.';
        }
        if (node.keyword.value === 'DURING') {
            return '# DURING\n\nLimits repeated execution to a non-negative DURATION. Only with ALL or EVERY; `0 SEC` is permitted.';
        }
        return undefined;
    }
}

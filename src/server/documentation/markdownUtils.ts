// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

/**
 * Tagged template for Markdown.
 *
 * Dynamic values in prose are escaped so that they cannot accidentally
 * introduce Markdown syntax. Code spans and fenced blocks preserve literals.
 *
 * Example:
 *
 *   md`
 *   # Interrupt
 *
 *   Mask: **${mask}**
 *   `
 *
 * Dynamic text is escaped only in Markdown prose. Within a Markdown code span
 * or fenced code block, a backslash is visible rather than an escape, so
 * escaping ordinary punctuation would corrupt source names and file paths.
 *
 * The context is derived only from the literal parts of the template. That
 * keeps dynamic content from being interpreted as Markdown while formatting.
 */
export function md(
    strings: TemplateStringsArray,
    ...values: readonly unknown[]
): string {
    let result = "";
    let inlineDelimiter = 0;
    let fenceDelimiter = 0;

    for (let i = 0; i < strings.length; i++) {
        const literal = strings[i]!;
        result += literal;

        // A run of backticks is a Markdown delimiter. A fenced block takes
        // precedence over inline-code spans, including its language header.
        for (let pos = 0; pos < literal.length;) {
            if (literal[pos] !== '`') {
                pos++;
                continue;
            }
            const start = pos;
            while (literal[pos] === '`') pos++;
            const count = pos - start;
            if (fenceDelimiter) {
                if (count >= fenceDelimiter) fenceDelimiter = 0;
            } else if (inlineDelimiter) {
                if (count === inlineDelimiter) inlineDelimiter = 0;
            } else if (count >= 3) {
                fenceDelimiter = count;
            } else {
                inlineDelimiter = count;
            }
        }

        if (i < values.length) {
            const value = String(values[i]);
            result += (inlineDelimiter || fenceDelimiter) ? value : escapeMarkdown(value);
        }
    }
    return result;
}

export function escapeMarkdown(
    text: string
): string {

    return text.replaceAll(
        /([\\`*_{}[\]()#+\-.!|>])/g,
        "\\$1"
    );
}

/** A dynamic code span must use a delimiter longer than any run in its value. */
export function inlineCode(value: string): string {
    let longestRun = 0;
    for (const match of value.matchAll(/`+/g)) longestRun = Math.max(longestRun, match[0].length);
    const delimiter = '`'.repeat(longestRun + 1);
    // CommonMark removes one surrounding space when both are present and
    // the content is not entirely spaces. Padding also separates backticks.
    const padding = value.startsWith('`') || value.endsWith('`')
        || (value.startsWith(' ') && value.endsWith(' ') && /[^ ]/.test(value)) ? ' ' : '';
    return `${delimiter}${padding}${value}${padding}${delimiter}`;
}

/** A field starts a new paragraph, independently of the caller's trailing newline. */
export function appendCodeField(documentation: string, label: string, value: string): string {
    return `${documentation.trimEnd()}\n\n**${label}:** ${inlineCode(value)}`;
}

/** Preserve literal PEARL source, including arbitrary backtick runs. */
export function pearlCode(text: string): string {
    // Even malformed inactive input may contain arbitrary backticks.
    let length = 3;
    for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
    const fence = '`'.repeat(length);
    return `${fence}pearl\n${text}\n${fence}`;
}

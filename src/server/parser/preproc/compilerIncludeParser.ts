// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { ParserDiagnosticCode } from '../parserDiagnosticCode';
import type { Location } from '../../core/location';
import type { ProblemCollection } from '../../core/problemCollection';
import { mapToOriginalLocation } from '../../core/sourceOffset';
import { SourceValue } from '../../core/sourceValue';
import type { CompilerDirectiveSyntax } from '../parserCompilerDirectives';

export interface CompilerIncludeSyntax {
    readonly keyword: SourceValue<string>;
    readonly path: SourceValue<string>;
    readonly setLine?: SourceValue<number>;
    readonly semicolon?: SourceValue<string>;
    /** Insertion point after the complete directive line (including CRLF). */
    readonly lineEnd: number;
}

/** A bounded line grammar. File paths are operating-system text, not PEARL
 * expressions. No main-stream access, path resolution or source mutation. */
export class CompilerIncludeParser {
    constructor(private readonly problems: ProblemCollection) {}

    parse(directive: CompilerDirectiveSyntax): CompilerIncludeSyntax | undefined {
        const keyword = directive.keyword.lexicalLocation;
        if (!keyword || directive.keyword.value !== '#INCLUDE') return undefined;
        const source = keyword.source;
        const lineEnd = directive.terminator.location.span.end;
        const start = keyword.span.end;
        const text = source.getText({ start, end: lineEnd }).replace(/(?:\r\n|\r|\n)$/, '');
        let i = 0;
        const whitespace = () => { while (i < text.length && /[ \t]/.test(text[i]!)) i++; };
        const value = <T>(v: T, a: number, b: number): SourceValue<T> => {
            const loc: Location = { source, span: { start: start + a, end: start + b } };
            return new SourceValue(v, mapToOriginalLocation(loc), loc);
        };
        const error = (code: ParserDiagnosticCode, message: string): undefined => {
            // Do not publish a zero-length EOF anchor before possible insertion.
            this.problems.error(directive.keyword.location ?? keyword, message, { code });
            return undefined;
        };
        const prefix = source.text.slice(0, keyword.span.start);
        if (!/^[ \t]*$/.test(prefix.slice(Math.max(prefix.lastIndexOf('\n'), prefix.lastIndexOf('\r')) + 1))) {
            return error(ParserDiagnosticCode.CompilerIncludeNotAtLineStart, '#INCLUDE must start a source line.');
        }
        whitespace();
        if (i === 0 || text.startsWith('/*', i)) return error(ParserDiagnosticCode.ExpectedCompilerIncludePath, 'Expected an unquoted file path after #INCLUDE.');
        const pathStart = i;
        while (i < text.length && !/[ \t;!"'#]/.test(text[i]!)) i++;
        if (i === pathStart) return error(ParserDiagnosticCode.ExpectedCompilerIncludePath, 'Expected an unquoted file path after #INCLUDE.');
        const path = value(text.slice(pathStart, i), pathStart, i);
        whitespace();
        let setLine: SourceValue<number> | undefined;
        if (/^SETLINE(?=[ \t=]|$)/.test(text.slice(i))) {
            i += 'SETLINE'.length;
            whitespace();
            if (text[i] === '=') { i++; whitespace(); }
            const numberStart = i;
            while (i < text.length && /[0-9]/.test(text[i]!)) i++;
            const number = Number(text.slice(numberStart, i));
            if (i === numberStart || !Number.isSafeInteger(number)) {
                return error(ParserDiagnosticCode.ExpectedSetlineInteger, 'Expected a non-negative integer after SETLINE.');
            }
            setLine = value(number, numberStart, i);
            whitespace();
        }
        let semicolon: SourceValue<string> | undefined;
        if (text[i] === ';') { semicolon = value(';', i, i + 1); i++; whitespace(); }
        // A trailing comment is not further PEARL source on the INCLUDE line.
        while (text.startsWith('/*', i)) {
            const end = text.indexOf('*/', i + 2);
            if (end < 0) return error(ParserDiagnosticCode.UnterminatedCompilerIncludeComment, 'Unterminated comment on the #INCLUDE line.');
            i = end + 2; whitespace();
        }
        if (i !== text.length && text[i] !== '!') return error(ParserDiagnosticCode.UnexpectedCompilerIncludeText, 'Unexpected text on the #INCLUDE line.');
        return { keyword: directive.keyword, path, lineEnd,
            ...(setLine ? { setLine } : {}), ...(semicolon ? { semicolon } : {}) };
    }
}

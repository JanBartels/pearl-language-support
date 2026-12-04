// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';

// The listings, not the provisional README predictions, are the compiler oracle.
export interface Listing {
    readonly errorLines: readonly number[];
    readonly warningLines: readonly number[];
    readonly aborted: boolean;
}

export function readListing(text: string): Listing {
    assert.match(text, /PowerPC-RTOS-PEARL90-16\.7-M/);
    let sourceLine: number | undefined;
    const errorLines: number[] = [];
    const warningLines: number[] = [];
    for (const line of text.split(/\r\n|\r|\n/)) {
        const source = /^=\s*(\d+)\s/.exec(line);
        if (source) sourceLine = Number(source[1]);
        if (/<ERROR>|<WARNING>/.test(line)) {
            assert.notEqual(sourceLine, undefined, 'Diagnostic without source line');
            (line.includes('<ERROR>') ? errorLines : warningLines).push(sourceLine!);
        }
    }
    const summary = /\b(\d+)\s+ERRORS?\./.exec(text);
    const aborted = /Premature end of input-file:ABORTED/.test(text);
    if (aborted) {
        assert.equal(summary, null);
        assert.ok(errorLines.length > 0);
    } else {
        assert.ok(summary, 'Missing compiler summary');
        assert.equal(errorLines.length, Number(summary[1]), 'Listing and summary disagree');
    }
    return { errorLines, warningLines, aborted };
}

/** Round 11 lists the original source lines verbatim apart from trailing spaces.
 * Aborted listings can omit the remaining source (no fabricated summary). */
export function assertRound11Listing(source: string, listing: string): Listing {
    return assertDatedListing(source, listing, '03-12-2026');
}

export function assertRound12Listing(source: string, listing: string): Listing {
    return assertDatedListing(source, listing, '04-12-2026');
}

function assertDatedListing(source: string, listing: string, date: string): Listing {
    assert.ok(listing.includes(date), 'Unexpected compiler listing date');
    const result = readListing(listing);
    const sourceLines = source.split(/\r\n|\r|\n/);
    if (sourceLines.at(-1) === '') sourceLines.pop();
    const echoed = [...listing.matchAll(/^=\s*(\d+) ([^\r\n]*)/gm)];
    assert.ok(echoed.length > 0);
    for (const [index, match] of echoed.entries()) {
        assert.equal(Number(match[1]), index + 1);
        assert.equal(match[2]!.trimEnd(), sourceLines[index]?.trimEnd(), `Listing source line ${index + 1}`);
    }
    if (!result.aborted) assert.equal(echoed.length, sourceLines.length);
    assert.deepEqual(result.warningLines, []);
    return result;
}

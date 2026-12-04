// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { SourceValue } from '../../core/sourceValue';
import { matchOperatorStructureOperand as matchStruct, matchOperatorScalarOperand as match } from '../operatorOperandTypeComparison';
import { isValueTransferCompatible, isIdentificationTypeCompatible } from '../semanticTypeComparison';
import { SemanticTypeKind as Kind, type SemanticType } from '../semanticType';

const fixed = (precision?: number): SemanticType => ({ kind: Kind.Fixed, precision });
const float = (precision?: number): SemanticType => ({ kind: Kind.Float, precision });
const char = (length?: number): SemanticType => ({ kind: Kind.Character, length });
const bit = (length?: number): SemanticType => ({ kind: Kind.Bit, length });
const ref = (target: SemanticType): SemanticType => ({ kind: Kind.Reference, target, targetInvariant: false });

test('FIXED operand matching uses both classes, not the direction of value widening', () => {
    for (let formal = 1; formal <= 31; formal++) {
        for (let actual = 1; actual <= 31; actual++) {
            assert.equal(match(fixed(formal), fixed(actual)), (formal <= 15) === (actual <= 15));
        }
    }
    assert.equal(match(fixed(), fixed(7)), true);
    assert.equal(match(fixed(), fixed(16)), false);
    assert.equal(match(fixed(0), fixed(15)), undefined);
    assert.equal(match(fixed(32), fixed(15)), undefined);
    assert.equal(isValueTransferCompatible(fixed(7), fixed(15)), false);
    assert.equal(isValueTransferCompatible(fixed(31), fixed(15)), true);
    assert.equal(isIdentificationTypeCompatible(fixed(7), fixed(15)), false);
});

test('FLOAT operator matching accepts the two measured precisions in both directions', () => {
    assert.equal(match(float(24), float(53)), true);
    assert.equal(match(float(53), float(24)), true);
    assert.equal(isValueTransferCompatible(float(24), float(53)), false);
    // Mixed numeric families are not covered by P18.
    assert.equal(match(float(53), fixed(15)), undefined);
    assert.equal(match(fixed(15), float(24)), undefined);
});

test('CHAR and BIT operators require exact lengths, including effective defaults', () => {
    for (const [family, length] of [[char, 3], [bit, 8]] as const) {
        assert.equal(match(family(length), family(length - 1)), false);
        assert.equal(match(family(length), family(length)), true);
        assert.equal(match(family(length), family(length + 1)), false);
        assert.equal(match(family(), family(1)), true);
        assert.equal(match(family(), family(2)), false);
    }
    assert.equal(isValueTransferCompatible(char(3), char(4)), true);
    assert.equal(isValueTransferCompatible(bit(8), bit(7)), true);
});

test('scalar matching does not invent REF compatibility or peel nested references', () => {
    assert.equal(match(fixed(7), ref(fixed(15))), true);
    assert.equal(match(fixed(7), ref(fixed(31))), false);
    assert.equal(match(fixed(7), ref(ref(fixed(15)))), undefined);
    assert.equal(match(ref(fixed(7)), ref(fixed(15))), undefined);
    assert.equal(match(fixed(7), {kind: Kind.VoidReference, targetInvariant: false}), undefined);
    assert.equal(match({kind: Kind.Struct, components: []}, {kind: Kind.Struct, components: []}), undefined);
});


test('STRUCT origin matching is independent of layout and repeated type resolution', () => {
    const origin = SourceValue.synthetic('STRUCT');
    const otherOrigin = SourceValue.synthetic('STRUCT');
    const components = [{name: SourceValue.synthetic('Value'), type: fixed(15)}];
    const a = {kind: Kind.Struct, origin, components} as const;
    const b = {...a, components: [...components]};
    const other = {...a, origin: otherOrigin};
    assert.equal(matchStruct(a, b), true);
    assert.equal(matchStruct(a, ref(b)), true);
    assert.equal(matchStruct(a, other), false);
    assert.equal(matchStruct(a, ref(other)), false);
    assert.equal(matchStruct(a, ref(ref(b))), undefined);
    assert.equal(matchStruct(ref(a), ref(b)), undefined);
    assert.equal(isValueTransferCompatible(a, other), true);
    assert.equal(isIdentificationTypeCompatible(a, other), true);
    const synthetic = {kind: Kind.Struct, components} as const;
    assert.equal(matchStruct(synthetic, synthetic), true);
    assert.equal(matchStruct(synthetic, {...synthetic}), false);
});

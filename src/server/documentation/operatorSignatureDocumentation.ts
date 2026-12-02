// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { OperatorSignature } from '../semantic/operatorDeclarationIndex';
import { formatSemanticType } from './semanticTypeDocumentation';

/** Render the compiler's selected signature, not an inferred overload list. */
export function operatorSignatureDocumentation(signature: OperatorSignature): string {
    const parameters = signature.parameters.map(p =>
        `${p.name.value} ${p.assignmentProtected ? 'INV ' : ''}${p.type ? formatSemanticType(p.type) : '?'}${p.byIdentification ? ' IDENT' : ''}`);
    const result = signature.resultType ? formatSemanticType(signature.resultType) : '?';
    return '# OPERATOR\n\n```pearl\n' +
        `OPERATOR ${signature.name.value}(${parameters.join(', ')}) RETURNS(${result});` +
        '\n```\n\nUser-defined operator.';
}

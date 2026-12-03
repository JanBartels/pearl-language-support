// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import type { AstLookupResult } from '../../../ast/astLookupResult';
import type { ProcedureSpecificationParameterNode } from '../../../ast/problem/procedures/procedureSpecificationParameterNode';
import { DocumentationProvider } from '../../documentationProvider';
import { identificationDocumentation, parameterProtectionDocumentation } from '../../parameterDocumentation';

export class ProcedureSpecificationParameterDocumentationProvider
    extends DocumentationProvider<ProcedureSpecificationParameterNode> {
    override getDocumentation(node: ProcedureSpecificationParameterNode, lookup: AstLookupResult): string | undefined {
        if (lookup.element === node.ident) {
            return identificationDocumentation;
        }
        if (lookup.element === node.invKeyword) {
            return parameterProtectionDocumentation;
        }
        return undefined;
    }
}

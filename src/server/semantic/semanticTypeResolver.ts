// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { SourceValue } from "../core/sourceValue";

import { ProcedureSignatureNode } from '../ast/problem/procedures/procedureSignatureNode';
import { ProcedureReferenceTargetNode } from '../ast/problem/types/procedureReferenceTargetNode';
import { ReferenceArrayTargetNode } from '../ast/problem/types/referenceArrayTargetNode';
import { SynchronizationTypeNode } from "../ast/problem/types/synchronizationTypeNode";
import { SynchronizationReferenceTargetNode } from '../ast/problem/types/synchronizationReferenceTargetNode';
import { ProcedureParameterTypeNode } from '../ast/problem/declarations/procedureParameterTypeNode';
import { FormalParameterTypeNode } from '../ast/problem/declarations/formalParameterNode';
import { AstKind } from "../ast/astKind";

import { ConstantFixedExpressionNode } from "../ast/problem/expressions/constantFixedExpressionNode";
import { DimensionAttributeNode } from "../ast/problem/dimensions/dimensionAttributeNode";

import { ProblemDataTypeNode } from "../ast/problem/types/problemDataTypeNode";
import { SimpleTypeNode } from "../ast/problem/types/simpleTypeNode";
import { NamedTypeNode } from "../ast/problem/types/namedTypeNode";
import { StructTypeNode } from "../ast/problem/types/structTypeNode";
import {
    RefTargetTypeNode,
    RefTypeNode
} from "../ast/problem/types/refTypeNode";

import { Environment } from "./environment";
import {
    CharacterType,
    BitType,
    FixedType,
    FloatType,
    NamedType,
    ReferenceType,
    ProcedureType,
    SemanticType,
    SemanticTypeKind,
    StructComponentType,
    StructType,
    VoidReferenceType
} from "./semanticType";

import {
    SemanticSymbol,
    TypeSymbol
} from "./symbol";

import { SymbolKind } from "./symbolKind";
import { resolveSymbol } from "./symbolResolver";


export interface SemanticTypeResolverContext {

    bind( source: SourceValue<string>, symbol: SemanticSymbol ): void;

    evaluateConstantFixedExpression(
        expression: ConstantFixedExpressionNode,
        environment: Environment
    ): bigint | undefined;

    resolveDimensionedType(
        elementType: SemanticType,
        dimension: DimensionAttributeNode,
        environment: Environment
    ): SemanticType | undefined;

    lookupForwardType(name: string, environment: Environment): TypeSymbol | undefined;

    getOrCreateUnresolvedReferenceTarget( name: SourceValue<string>, environment: Environment ): TypeSymbol;

    markForwardReference( symbol: TypeSymbol, source: SourceValue<string> ): void;

    resolveUnderlyingType(type: SemanticType): SemanticType | undefined;

    reportInvariantReferenceResult(source: SourceValue<string>): void;

    reportUnknownType( name: SourceValue<string> ): void;

    reportExpectedType( name: SourceValue<string>, symbol: SemanticSymbol ): void;
}


export class SemanticTypeResolver {

    constructor( private readonly context: SemanticTypeResolverContext ) {
    }

    resolve( node: ProblemDataTypeNode, environment: Environment ): SemanticType | undefined {

        switch (node.kind) {

            case AstKind.SynchronizationType:
                return { kind: (node as SynchronizationTypeNode).keyword.value === "SEMA"
                    ? SemanticTypeKind.Sema
                    : SemanticTypeKind.Bolt };

            case AstKind.SimpleType:
                return this.resolveSimpleType( node as SimpleTypeNode, environment );

            case AstKind.NamedType:
                return this.resolveNamedType( node as NamedTypeNode, environment );

            case AstKind.StructType:
                return this.resolveStructType( node as StructTypeNode, environment );

            case AstKind.RefType:
                return this.resolveRefType( node as RefTypeNode, environment );

            default:
                throw new Error( `Unsupported problem data type AST kind: ${node.kind}` );
        }
    }


    /** Also used for SPC signatures, keeping type resolution outside the parser. */
    resolveProcedureParameterType(
        node: FormalParameterTypeNode,
        environment: Environment
    ): SemanticType | undefined {
        if (!(node instanceof ProcedureParameterTypeNode)) {
            return this.resolve(node, environment);
        }
        switch (node.keyword.value) {
            case 'SEMA': return { kind: SemanticTypeKind.Sema };
            case 'BOLT': return { kind: SemanticTypeKind.Bolt };
            case 'IRPT':
            case 'INTERRUPT': return { kind: SemanticTypeKind.Interrupt };
            case 'DATION': {
                const values = node.qualifiers.map(value => value.value);
                const direction = values.find(value => value === 'IN' || value === 'OUT' || value === 'INOUT');
                const dationClass = values.find(value => value === 'ALPHIC' || value === 'BASIC' || value === 'ALL');
                // RTOS-UH 5.7.10: missing direction is intentional in
                // ENTRY(DATION ALPHIC IDENT). It accepts IN, OUT and INOUT
                // dations, unlike an explicitly specified INOUT parameter.
                if (dationClass === 'ALPHIC' || dationClass === 'BASIC' || dationClass === 'ALL') {
                    return { kind: SemanticTypeKind.Dation, direction, dationClass };
                }
                return undefined;
            }
            default: return undefined; // SIGNAL is not yet a semantic type.
        }
    }

    /** RTOS-UH K12-K19 and TEST11: REF INV is not a valid callable result type.
     * Resolve the declared type (and its bindings) first, then validate the
     * result position. An invalid result stays unknown for body/call checks. */
    resolveProcedureResultType(
        node: ProblemDataTypeNode,
        environment: Environment
    ): SemanticType | undefined {
        const type = this.resolve(node, environment);
        const underlying = type && this.context.resolveUnderlyingType(type);
        if ((underlying?.kind === SemanticTypeKind.Reference
            || underlying?.kind === SemanticTypeKind.VoidReference)
            && underlying.targetInvariant) {
            // A protected reference result is either written directly or
            // introduced through a named type. Point at the actual use site.
            if (node.kind === AstKind.RefType) {
                const ref = node as RefTypeNode;
                this.context.reportInvariantReferenceResult(ref.targetInv ?? ref.keyword);
            } else if (node.kind === AstKind.NamedType) {
                this.context.reportInvariantReferenceResult((node as NamedTypeNode).name);
            }
            return undefined;
        }
        return type;
    }

    resolveProcedureSignature(
        node: ProcedureSignatureNode,
        environment: Environment
    ): ProcedureType {
        return {
            kind: SemanticTypeKind.Procedure,
            parameters: node.parameters.flatMap(parameter => {
                let type = this.resolveProcedureParameterType(parameter.type, environment);
                if (type && parameter.dimensions) {
                    type = { kind: SemanticTypeKind.VirtualArray,
                        elementType: type, rank: parameter.dimensions.rank };
                }
                return Array.from({ length: parameter.parameterCount }, () => ({
                    type,
                    byIdentification: parameter.ident !== undefined,
                    assignmentProtected: parameter.invKeyword !== undefined
                }));
            }),
            hasResult: node.returnsKeyword !== undefined,
            resultType: node.resultType ? this.resolveProcedureResultType(node.resultType, environment) : undefined,
            callingConvention: node.keyword.value.endsWith('_C') ? 'C' : 'PEARL' 
        };
    }

    private resolveSimpleType( node: SimpleTypeNode, environment: Environment ): SemanticType | undefined {

        const value = this.resolvePrecisionOrLength( node, environment );

        if (   node.precisionOrLength !== undefined
            && value === undefined
        ) {
            return undefined;
        }

        switch (node.keyword.value) {

            case "FIXED":
                return { kind: SemanticTypeKind.Fixed, precision: value } satisfies FixedType;

            case "FLOAT":
                return { kind: SemanticTypeKind.Float, precision: value } satisfies FloatType;

            case "BIT":
                return { kind: SemanticTypeKind.Bit, length: value } satisfies BitType;

            case "CHAR":
            case "CHARACTER":
                return { kind: SemanticTypeKind.Character, length: value } satisfies CharacterType;

            case "CLOCK":
                return { kind: SemanticTypeKind.Clock };

            case "DUR":
            case "DURATION":
                return { kind: SemanticTypeKind.Duration };

            default:
                throw new Error( `Unsupported simple type '${node.keyword.value}'.` );
        }
    }


    private resolvePrecisionOrLength( node: SimpleTypeNode, environment: Environment ): number | undefined {

        if (!node.precisionOrLength) {
            return undefined;
        }

        const value = this.context.evaluateConstantFixedExpression( node.precisionOrLength, environment );

        if (value === undefined) {
            return undefined;
        }

        const numericValue = Number(value);

        return Number.isSafeInteger(numericValue)
            ? numericValue
            : undefined;
    }


    private resolveNamedType( node: NamedTypeNode, environment: Environment ): NamedType | undefined {

        const symbol = resolveSymbol( environment, node.name.value );

        if (!symbol) {
            this.context.reportUnknownType( node.name );
            return undefined;
        }

        if (symbol.kind !== SymbolKind.Type) {
            this.context.reportExpectedType( node.name, symbol );
            return undefined;
        }

        const typeSymbol = symbol as TypeSymbol;

        this.context.bind( node.name, typeSymbol );

        return {
            kind: SemanticTypeKind.Named,
            symbol: typeSymbol
        };
    }


    private resolveStructType( node: StructTypeNode, environment: Environment ): StructType | undefined {

        const components: StructComponentType[] = [];

        for (const component of node.components) {

            let componentType = this.resolve( component.type, environment );

            if (!componentType) {
                continue;
            }

            if (component.dimension) {

                const dimensionedType = this.context.resolveDimensionedType( componentType, component.dimension, environment );

                if (!dimensionedType) {
                    continue;
                }

                componentType =  dimensionedType;
            }

            for ( const identifier of component.identifiers.identifiers ) {

                components.push({
                    name: identifier,
                    type: componentType
                });
                // Component declarations are not lexical scope members. Bind
                // their SourceValues so Find References also works when the
                // cursor is on the declaration rather than on a use.
                this.context.bind(identifier, {
                    kind: SymbolKind.StructComponent,
                    name: identifier,
                    type: componentType
                });
            }
        }

        return {
            kind: SemanticTypeKind.Struct,
            origin: node.keyword,
            components
        };
    }


    private resolveRefType( node: RefTypeNode, environment: Environment ): ReferenceType | VoidReferenceType | undefined {

        if (    node.target.kind === AstKind.StructType
            && (node.target as StructTypeNode).components.length === 0
        ) {
            return {
                kind: SemanticTypeKind.VoidReference,
                targetInvariant: node.targetInv !== undefined
            };
        }

        const target = this.resolveReferenceTarget( node.target, environment );

        if (!target) {
            return undefined;
        }

        return {
            kind: SemanticTypeKind.Reference,
            target,
            targetInvariant: node.targetInv !== undefined
        };
    }


    private resolveReferenceTarget( node: RefTargetTypeNode, environment: Environment ): SemanticType | undefined {

        switch (node.kind) {

            case AstKind.TaskReferenceTarget:
                return { kind: SemanticTypeKind.Task };

            case AstKind.SynchronizationReferenceTarget: {
                const target = node as SynchronizationReferenceTargetNode;
                return { kind: target.keyword.value === 'SEMA'
                    ? SemanticTypeKind.Sema
                    : SemanticTypeKind.Bolt };
            }

            case AstKind.ProcedureParameterType:
                return this.resolveProcedureParameterType(node as ProcedureParameterTypeNode, environment);

            case AstKind.ProcedureReferenceTarget:
                return this.resolveProcedureSignature(
                    (node as ProcedureReferenceTargetNode).signature, environment
                );

            case AstKind.ReferenceArrayTarget: {
                const array = node as ReferenceArrayTargetNode;
                const elementType = this.resolve(array.elementType, environment);
                return elementType ? {
                    kind: SemanticTypeKind.VirtualArray,
                    elementType, rank: array.dimensions.rank
                } : undefined;
            }

            case AstKind.SimpleType:
                return this.resolveSimpleType( node as SimpleTypeNode, environment );

            case AstKind.StructType:
                return this.resolveStructType( node as StructTypeNode, environment );

            case AstKind.NamedType:
                return this.resolveReferenceNamedType( node as NamedTypeNode, environment );

            default:
                throw new Error( `Unsupported REF target AST kind: ${node.kind}` );
        }
    }


    private resolveReferenceNamedType( node: NamedTypeNode, environment: Environment ): NamedType | undefined {

        const visible = resolveSymbol( environment, node.name.value );

        if (visible) {

            if (visible.kind !== SymbolKind.Type) {
                this.context.reportExpectedType( node.name, visible );
                return undefined;
            }

            const typeSymbol = visible as TypeSymbol;

            this.context.bind( node.name, typeSymbol );

            return {
                kind: SemanticTypeKind.Named,
                symbol: typeSymbol
            };
        }

        /*
         * RTOS-UH permits an unknown type identifier
         * as target of REF.
         *
         * A pre-indexed later TYPE declaration takes
         * precedence over a permanently unresolved
         * reference target.
         */
        const forward = this.context.lookupForwardType( node.name.value, environment );

        if (forward) {

            this.context.bind( node.name, forward );

            this.context.markForwardReference( forward, node.name );

            return {
                kind: SemanticTypeKind.Named,
                symbol: forward
            };
        }

        const unresolved = this.context.getOrCreateUnresolvedReferenceTarget( node.name, environment );

        this.context.bind( node.name, unresolved );

        this.context.markForwardReference( unresolved, node.name );

        return {
            kind: SemanticTypeKind.Named,
            symbol: unresolved
        };
    }

}

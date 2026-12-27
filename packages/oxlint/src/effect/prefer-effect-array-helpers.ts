import type { Context, CreateRule, ESTree } from "@oxlint/plugins"
import { effectModulesOf, memberName, objectName, propertyKey, variableOf } from "../source.ts"

type Node = ESTree.Node

const isNumber = (node: Node, value: number) => node.type === "Literal" && node.value === value

// The operators that turn `length <op> n` into "is empty" or "is non-empty", keyed by the side the length is on.
const lengthOnTheLeft: ReadonlyArray<readonly [string, number]> = [
  ["===", 0],
  ["==", 0],
  ["!==", 0],
  ["!=", 0],
  [">", 0],
  ["<=", 0],
  ["<", 1],
  [">=", 1]
]
const lengthOnTheRight: ReadonlyArray<readonly [string, number]> = [
  ["===", 0],
  ["==", 0],
  ["!==", 0],
  ["!=", 0],
  ["<", 0],
  [">=", 0],
  [">", 1],
  ["<=", 1]
]

const measured = (node: Node): Node | undefined =>
  node.type === "MemberExpression" && !node.optional && memberName(node) === "length" ? node.object : undefined

/** The value whose emptiness a comparison tests, such as `xs` in `xs.length === 0`. */
const testedValue = ({ left, operator, right }: ESTree.BinaryExpression): Node | undefined => {
  if (lengthOnTheLeft.some(([op, n]) => op === operator && isNumber(right, n))) return measured(left)
  if (lengthOnTheRight.some(([op, n]) => op === operator && isNumber(left, n))) return measured(right)
  return undefined
}

const arrayTypes = new Set(["Array", "NonEmptyArray", "NonEmptyReadonlyArray", "ReadonlyArray"])

const nothingTypes = new Set(["TSNullKeyword", "TSUndefinedKeyword"])

const typeName = (node: ESTree.TSTypeReference): string | undefined => {
  if (node.typeName.type === "Identifier") return node.typeName.name
  return node.typeName.type === "TSQualifiedName" ? node.typeName.right.name : undefined
}

const isArrayType = (node: Node): boolean => {
  if (node.type === "TSTypeOperator") return node.operator === "readonly" && isArrayType(node.typeAnnotation)
  if (node.type === "TSTypeReference") return arrayTypes.has(typeName(node) ?? "")
  if (node.type === "TSUnionType") return isArrayOrNothing(node)
  return node.type === "TSArrayType" || node.type === "TSTupleType"
}

const isArrayOrNothing = ({ types }: ESTree.TSUnionType): boolean => {
  const present = types.filter((type) => !nothingTypes.has(type.type))
  return present.length > 0 && present.every(isArrayType)
}

// Calls whose answer is an array whoever they are called on: `text.split(",")`, `items.map(toLabel)`.
const arrayMethods = new Set(["filter", "flatMap", "map", "split", "toReversed", "toSorted", "toSpliced"])

const nativeArrayFunctions = new Set(["from", "of"])

const effectArrayFunctions = new Set([
  "append",
  "appendAll",
  "dedupe",
  "dedupeWith",
  "difference",
  "drop",
  "dropWhile",
  "empty",
  "filter",
  "filterMap",
  "flatMap",
  "flatten",
  "fromIterable",
  "getSomes",
  "getSuccesses",
  "intersection",
  "map",
  "prepend",
  "prependAll",
  "reverse",
  "sort",
  "sortBy",
  "sortWith",
  "take",
  "takeWhile",
  "union"
])

// `globalThis.Array.from`, as a file that imports Effect's `Array` writes it.
const isGlobalArray = (callee: Node) =>
  callee.type === "MemberExpression" && objectName(callee.object) === "globalThis" && memberName(callee.object) === "Array"

const isArrayCall = (node: ESTree.CallExpression, modules: ReadonlyMap<string, string>): boolean => {
  const method = memberName(node.callee)
  const owner = objectName(node.callee)
  if (method === undefined) return false
  const module = owner === undefined ? undefined : modules.get(owner)
  if (module !== undefined) return module === "Array" && effectArrayFunctions.has(method)
  return arrayMethods.has(method) || ((owner === "Array" || isGlobalArray(node.callee)) && nativeArrayFunctions.has(method))
}

const literalMembers = (type: Node): ReadonlyArray<Node> => type.type === "TSTypeLiteral" ? type.members : []

/** The members of the interface or type alias a statement declares under this name. */
const declaredMembers = (statement: Node, name: string): ReadonlyArray<Node> | undefined => {
  const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement
  if (declaration?.type === "TSInterfaceDeclaration" && declaration.id.name === name) return declaration.body.body
  if (declaration?.type === "TSTypeAliasDeclaration" && declaration.id.name === name) {
    return literalMembers(declaration.typeAnnotation)
  }
  return undefined
}

const membersOf = (context: Context, type: Node): ReadonlyArray<Node> => {
  if (type.type !== "TSTypeReference") return literalMembers(type)
  if (type.typeName.type !== "Identifier") return []
  for (const statement of context.sourceCode.ast.body) {
    const members = declaredMembers(statement, type.typeName.name)
    if (members !== undefined) return members
  }
  return []
}

const memberType = (context: Context, type: Node | null | undefined, name: string): Node | undefined => {
  if (!type) return undefined
  for (const member of membersOf(context, type)) {
    if (member.type !== "TSPropertySignature" || member.computed || member.key.type !== "Identifier") continue
    if (member.key.name === name) return member.typeAnnotation?.typeAnnotation
  }
  return undefined
}

/** The type of the field a parameter or variable takes out of an annotated pattern: `({ posts }: Props)`. */
const destructuredType = (context: Context, binding: Node): Node | undefined => {
  const value = binding.parent?.type === "AssignmentPattern" ? binding.parent : binding
  const property = value.parent
  if (property?.type !== "Property" || property.parent.type !== "ObjectPattern") return undefined
  const key = propertyKey(property)
  return key === undefined ? undefined : memberType(context, property.parent.typeAnnotation?.typeAnnotation, key)
}

const bindingType = (context: Context, identifier: Node, name: string): Node | undefined => {
  const definition = variableOf(context, identifier, name)?.defs[0]
  if (definition?.type !== "Variable" && definition?.type !== "Parameter") return undefined
  const binding = definition.name
  if (binding.type !== "Identifier") return undefined
  return binding.typeAnnotation?.typeAnnotation ?? destructuredType(context, binding)
}

/** The type written for a name or a path of fields, when this file spells it out. */
const writtenType = (context: Context, node: Node): Node | undefined => {
  if (node.type === "Identifier") return bindingType(context, node, node.name)
  const name = memberName(node)
  return node.type === "MemberExpression" && name !== undefined
    ? memberType(context, writtenType(context, node.object), name)
    : undefined
}

/** The value a variable without a written type is declared with. */
const initialValue = (context: Context, node: Node): Node | undefined => {
  if (node.type !== "Identifier") return undefined
  const definition = variableOf(context, node, node.name)?.defs[0]?.node
  if (definition?.type !== "VariableDeclarator" || definition.id.type !== "Identifier") return undefined
  return definition.id.typeAnnotation ? undefined : (definition.init ?? undefined)
}

const isArray = (context: Context, modules: ReadonlyMap<string, string>, node: Node): boolean => {
  if (node.type === "ArrayExpression") return true
  if (node.type === "CallExpression") return isArrayCall(node, modules)
  const type = writtenType(context, node)
  if (type !== undefined && isArrayType(type)) return true
  const value = initialValue(context, node)
  return value !== undefined && isArray(context, modules, value)
}

const rule: CreateRule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Test an array's emptiness with `Array.isReadonlyArrayEmpty` or `Array.isReadonlyArrayNonEmpty` (prefer-effect-array-helpers).",
      url: "https://github.com/devinjameson/effect-traits/blob/main/oxlint/effect/prefer-effect-array-helpers.md"
    }
  },
  create: (context) => {
    const modules = effectModulesOf(context.sourceCode.ast)
    return {
      BinaryExpression: (node) => {
        const value = testedValue(node)
        // The rule has no types, so it speaks only where the file shows an array. Strings and bytes have a length too.
        if (value === undefined || !isArray(context, modules, value)) return
        context.report({
          node,
          message:
            "Test emptiness with `Array.isReadonlyArrayEmpty` or `Array.isReadonlyArrayNonEmpty`, or use `Array.match` when both cases produce a value (prefer-effect-array-helpers)."
        })
      }
    }
  }
}

export default rule

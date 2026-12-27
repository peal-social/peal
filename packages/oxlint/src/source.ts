import type { Context, ESTree, Scope, Variable } from "@oxlint/plugins"

type Node = ESTree.Node

export const isBlankLineBetween = (context: Context, from: number, to: number): boolean =>
  /\n[ \t]*\r?\n/.test(context.sourceCode.text.slice(from, to))

export const startOfNextLine = (context: Context, offset: number): number => {
  const newline = context.sourceCode.text.indexOf("\n", offset)
  return newline === -1 ? context.sourceCode.text.length : newline + 1
}

export const isSameLine = (context: Context, from: number, to: number): boolean =>
  !context.sourceCode.text.slice(from, to).includes("\n")

export const memberName = (node: Node | null | undefined): string | undefined => {
  if (node?.type !== "MemberExpression" || node.computed) return undefined
  return node.property.type === "Identifier" ? node.property.name : undefined
}

export const objectName = (node: Node | null | undefined): string | undefined => {
  if (node?.type !== "MemberExpression") return undefined
  return node.object.type === "Identifier" ? node.object.name : undefined
}

export const isCallOf = (node: Node | null | undefined, object: string, property: string): boolean =>
  node?.type === "CallExpression" && objectName(node.callee) === object && memberName(node.callee) === property

export const propertyKey = (node: Node): string | undefined => {
  if (node.type !== "Property" || node.computed) return undefined
  if (node.key.type === "Identifier") return node.key.name
  return node.key.type === "Literal" && typeof node.key.value === "string" ? node.key.value : undefined
}

export const isFunction = (node: Node): boolean =>
  node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression" ||
  node.type === "FunctionDeclaration"

export const containsDelegatedYield = (node: Node): boolean => {
  let found = false
  const visit = (value: unknown): void => {
    if (found || value === null || typeof value !== "object") return
    if (globalThis.Array.isArray(value)) {
      value.forEach(visit)
      return
    }
    const child = value as Node
    if (typeof child.type !== "string") return
    if (child.type === "YieldExpression" && child.delegate) {
      found = true
      return
    }
    if (isFunction(child)) return
    for (const [key, entry] of Object.entries(child)) {
      if (key !== "parent") visit(entry)
    }
  }
  visit(node)
  return found
}

/** The names a file binds to Effect's modules, such as `Array` or `Option`, each with the module it stands for. */
export const effectModulesOf = (program: ESTree.Program): ReadonlyMap<string, string> => {
  const modules = new Map<string, string>()
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration" || !/^effect(\/|$)/.test(statement.source.value)) continue
    for (const specifier of statement.specifiers) {
      if (specifier.type === "ImportNamespaceSpecifier") {
        modules.set(specifier.local.name, statement.source.value.split("/").at(-1) ?? "")
      } else if (specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier") {
        modules.set(specifier.local.name, specifier.imported.name)
      }
    }
  }
  return modules
}

export const variableOf = (context: Context, identifier: Node, name: string): Variable | undefined => {
  for (let scope: Scope | null = context.sourceCode.getScope(identifier); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(name)
    if (variable !== undefined) return variable
  }
  return undefined
}

/** What a callback answers: an arrow's expression, or the `return` a block consists of. */
export const returnedBy = (node: Node | null | undefined): Node | undefined => {
  if (node?.type !== "ArrowFunctionExpression") return undefined
  if (node.body.type !== "BlockStatement") return node.body
  const only = node.body.body.length === 1 ? node.body.body[0] : undefined
  return only?.type === "ReturnStatement" ? (only.argument ?? undefined) : undefined
}

export const isEmptyArray = (node: Node | null | undefined): boolean =>
  node?.type === "ArrayExpression" && node.elements.length === 0

export const isSingletonArray = (node: Node | null | undefined): boolean =>
  node?.type === "ArrayExpression" && node.elements.length === 1 && node.elements[0]?.type !== "SpreadElement"

// `Effect.fn(body)`, `Effect.fnUntraced(body)` and `Effect.fn("span")(body)`.
const isEffectFn = (node: Node): boolean =>
  node.type === "CallExpression"
    ? isEffectFn(node.callee)
    : objectName(node) === "Effect" && ["fn", "fnUntraced"].includes(memberName(node) ?? "")

/** The name a function is declared under: `function name`, `const name = () =>` or `const name = Effect.fn(...)`. */
export const declaredNameOf = (fn: Node): ESTree.BindingIdentifier | undefined => {
  if (fn.type === "FunctionDeclaration") return fn.id ?? undefined
  let value = fn
  if (value.parent?.type === "CallExpression" && value.parent.callee !== value && isEffectFn(value.parent)) {
    value = value.parent
  }
  const declarator = value.parent
  return declarator?.type === "VariableDeclarator" && declarator.init === value && declarator.id.type === "Identifier"
    ? declarator.id
    : undefined
}

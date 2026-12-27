import type { Context, CreateRule, ESTree } from "@oxlint/plugins"
import { isBlankLineBetween, isFunction, isSameLine, startOfNextLine } from "../source.ts"

type Node = ESTree.Node

const definitions = new Set([
  "ClassDeclaration",
  "FunctionDeclaration",
  "TSDeclareFunction",
  "TSEnumDeclaration",
  "TSInterfaceDeclaration",
  "TSModuleDeclaration",
  "TSTypeAliasDeclaration",
  "VariableDeclaration"
])

const definitionOf = (statement: Node): Node | undefined => {
  const declaration = statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration"
    ? statement.declaration
    : statement
  return declaration && definitions.has(declaration.type) ? declaration : undefined
}

const nameOf = (definition: Node): string | undefined => {
  if (definition.type === "VariableDeclaration") {
    const id = definition.declarations.length === 1 ? definition.declarations[0]?.id : undefined
    return id?.type === "Identifier" ? id.name : undefined
  }
  return "id" in definition && definition.id?.type === "Identifier" ? definition.id.name : undefined
}

const isType = (definition: Node) =>
  definition.type === "TSTypeAliasDeclaration" || definition.type === "TSInterfaceDeclaration"

/** `const Role = Schema.Literals(...)` and `type Role = typeof Role.Type`, in either order. */
const derivesFrom = (context: Context, type: Node, source: Node) => {
  const name = nameOf(source)
  return isType(type) && name !== undefined &&
    (nameOf(type) === name || new RegExp(`\\btypeof ${name}\\b`).test(context.sourceCode.getText(type)))
}

const isOverload = (previous: Node, next: Node) =>
  previous.type === "TSDeclareFunction" && nameOf(previous) === nameOf(next)

const isLiteralCall = (node: Node | null | undefined): boolean =>
  node?.type === "CallExpression" && node.arguments.every(({ type }) => type === "Literal" || type === "TemplateLiteral")

// A definition the formatter may wrap, and that is still one line of thought: a pattern, a sentence, `Rejection("Closed")`.
const isShortValue = (node: Node | null | undefined): boolean =>
  node?.type === "Literal" || node?.type === "TemplateLiteral" || isLiteralCall(node)

// A line of a compact group, such as a run of limits or of rejections. A one-line helper is a definition of its own.
const isCompact = (context: Context, definition: Node): boolean => {
  if (definition.type === "FunctionDeclaration" || definition.type === "TSDeclareFunction") return false
  if (definition.type === "VariableDeclaration") {
    if (definition.declarations.some(({ init }) => init && isFunction(init))) return false
    if (definition.declarations.every(({ init }) => isShortValue(init))) return true
  }
  if (definition.type === "ClassDeclaration" && definition.body.body.length === 0 && isShortValue(definition.superClass)) {
    return true
  }
  return isSameLine(context, definition.range[0], definition.range[1])
}

const mayTouch = (context: Context, previous: Node, next: Node): boolean =>
  isOverload(previous, next) || derivesFrom(context, next, previous) || derivesFrom(context, previous, next) ||
  (isCompact(context, previous) && isCompact(context, next))

const rule: CreateRule = {
  meta: {
    type: "layout",
    fixable: "whitespace",
    docs: {
      description: "Put a blank line between independent top-level definitions (separate-top-level-definitions).",
      url: "https://github.com/devinjameson/effect-traits/blob/main/.agents/traits/separate-top-level-definitions.md"
    }
  },
  create: (context) => ({
    Program: ({ body }) => {
      body.forEach((statement, index) => {
        const before = index === 0 ? undefined : body[index - 1]
        const previous = before && definitionOf(before)
        const next = definitionOf(statement)
        if (before === undefined || previous === undefined || next === undefined) return
        if (isBlankLineBetween(context, before.range[1], statement.range[0])) return
        if (mayTouch(context, previous, next)) return
        const message = "Put a blank line between independent top-level definitions (separate-top-level-definitions)."
        if (isSameLine(context, before.range[1], statement.range[0])) {
          context.report({ node: statement, message })
          return
        }
        const lineStart = startOfNextLine(context, before.range[1])
        context.report({
          node: statement,
          message,
          fix: (fixer) => fixer.insertTextBeforeRange([lineStart, lineStart], "\n")
        })
      })
    }
  })
}

export default rule

import type { CreateRule, ESTree } from "@oxlint/plugins"
import { declaredNameOf, memberName } from "../source.ts"

type Node = ESTree.Node

const primitives: Readonly<Record<string, string>> = {
  TSBooleanKeyword: "boolean",
  TSNumberKeyword: "number",
  TSStringKeyword: "string"
}

const nothingTypes = new Set(["TSNullKeyword", "TSUndefinedKeyword"])

const primitiveOfType = (type: Node | null | undefined): string | undefined => {
  if (type?.type !== "TSUnionType") return type ? primitives[type.type] : undefined
  const present = type.types.filter((member) => !nothingTypes.has(member.type))
  return present.length === 1 ? primitiveOfType(present[0]) : undefined
}

const bindingOf = (parameter: Node): ESTree.BindingIdentifier | undefined => {
  const binding = parameter.type === "AssignmentPattern" ? parameter.left : parameter
  return binding.type === "Identifier" ? binding as ESTree.BindingIdentifier : undefined
}

const primitiveOf = (parameter: Node) => primitiveOfType(bindingOf(parameter)?.typeAnnotation?.typeAnnotation)

// Pairs whose order is a convention, so a call can't mistake one for the other.
const orderedPairs = new Set([
  "a b",
  "before after",
  "from to",
  "key value",
  "left right",
  "min max",
  "name value",
  "previous next",
  "self that",
  "start end",
  "width height",
  "x y"
])

const rule: CreateRule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Pass neighbouring parameters of one primitive type as named fields (name-parameters-with-an-object).",
      url: "https://github.com/devinjameson/effect-traits/blob/main/.agents/traits/name-parameters-with-an-object.md"
    }
  },
  create: (context) => {
    const found: Array<{ readonly message: string; readonly name: string; readonly node: Node }> = []
    // `h.lazy(view, ...args)` compares each argument to reuse the view, so a new object per render would defeat it.
    const lazyViews = new Set<string>()
    const check = (name: string, parameters: ReadonlyArray<Node>) => {
      // The trait lets one or two parameters stay positional when the function's name makes them obvious. A rule can't
      // judge that, so two are left to review and it speaks from three on.
      if (parameters.length < 3) return
      for (const [index, parameter] of parameters.slice(1).entries()) {
        const first = bindingOf(parameters[index]!)?.name
        const second = bindingOf(parameter)?.name
        const primitive = primitiveOf(parameter)
        if (primitive === undefined || primitiveOf(parameters[index]!) !== primitive) continue
        if (orderedPairs.has(`${first} ${second}`)) continue
        found.push({
          name,
          node: parameter,
          message:
            `\`${name}\` takes \`${first}\` and \`${second}\` side by side, both ${primitive}, so a call can swap them unnoticed; pass what follows its main subject as one readonly object (name-parameters-with-an-object).`
        })
        return
      }
    }
    const checkFunction = (fn: ESTree.Function | ESTree.ArrowFunctionExpression) => {
      const name = declaredNameOf(fn)
      if (name !== undefined) check(name.name, fn.params)
    }
    return {
      ArrowFunctionExpression: checkFunction,
      CallExpression: (node) => {
        if (memberName(node.callee) !== "lazy") return
        const [first] = node.arguments
        const view = first?.type === "TSInstantiationExpression" ? first.expression : first
        if (view?.type === "Identifier") lazyViews.add(view.name)
      },
      FunctionDeclaration: checkFunction,
      FunctionExpression: checkFunction,
      "Program:exit": () => {
        for (const { message, name, node } of found) {
          if (!lazyViews.has(name)) context.report({ message, node })
        }
      },
      TSMethodSignature: (node) => {
        if (node.key.type === "Identifier") check(node.key.name, node.params)
      },
      TSPropertySignature: (node) => {
        const type = node.typeAnnotation?.typeAnnotation
        if (type?.type === "TSFunctionType" && node.key.type === "Identifier") check(node.key.name, type.params)
      }
    }
  }
}

export default rule

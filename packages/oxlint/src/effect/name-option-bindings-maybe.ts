import type { CreateRule, ESTree } from "@oxlint/plugins"
import { effectModulesOf, memberName, objectName } from "../source.ts"

type Node = ESTree.Node

type Modules = ReadonlyMap<string, string>

// Functions that answer an Option once they have this many arguments. With fewer, the data-last form answers a function.
const optionFunctions: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  Array: { findFirst: 2, findLast: 2, get: 2, head: 1, last: 1 },
  Cause: { findErrorOption: 1 },
  Exit: { findErrorOption: 1 },
  HashMap: { get: 2 },
  MutableHashMap: { get: 2 },
  Option: {
    all: 1,
    filter: 2,
    firstSomeOf: 1,
    flatMap: 2,
    fromIterable: 1,
    fromNullOr: 1,
    fromNullishOr: 1,
    fromUndefinedOr: 1,
    getFailure: 1,
    getSuccess: 1,
    map: 2,
    orElse: 2,
    some: 1
  },
  Record: { get: 2 }
}

const decoders = new Set(["decodeOption", "decodeUnknownOption", "encodeOption", "encodeUnknownOption"])

const effectsOfOptions = new Set(["option", "serviceOption"])

const aritiesOf = (modules: Modules, node: Node): number | undefined => {
  const owner = modules.get(objectName(node) ?? "")
  return owner === undefined ? undefined : optionFunctions[owner]?.[memberName(node) ?? ""]
}

/** Whether a step of a pipe answers an Option: `Option.fromNullishOr`, or `Option.map(f)` with its data left out. */
const isOptionStep = (modules: Modules, step: Node | undefined): boolean => {
  if (step === undefined) return false
  if (step.type === "CallExpression") return aritiesOf(modules, step.callee) === step.arguments.length + 1
  return aritiesOf(modules, step) === 1
}

const isOptionalDecode = (modules: Modules, node: ESTree.CallExpression) =>
  node.callee.type === "CallExpression" && decoders.has(memberName(node.callee.callee) ?? "") &&
  modules.get(objectName(node.callee.callee) ?? "") === "Schema"

// `pipe(row, …)` and `row.pipe(…)`.
const isPipe = (callee: Node) =>
  memberName(callee) === "pipe" || (callee.type === "Identifier" && callee.name === "pipe")

const yieldsOption = (modules: Modules, { argument: effect, delegate }: ESTree.YieldExpression): boolean => {
  if (!delegate || effect?.type !== "CallExpression") return false
  return isEffectOfOption(modules, memberName(effect.callee) === "pipe" ? effect.arguments.at(-1) : effect.callee)
}

const answersOption = (modules: Modules, node: Node | null | undefined): boolean => {
  if (node?.type === "YieldExpression") return yieldsOption(modules, node)
  if (node?.type !== "CallExpression") return false
  if (isPipe(node.callee)) return isOptionStep(modules, node.arguments.at(-1))
  const arity = aritiesOf(modules, node.callee)
  return (arity !== undefined && node.arguments.length >= arity) || isOptionalDecode(modules, node)
}

const isEffectOfOption = (modules: Modules, node: Node | null | undefined) =>
  (modules.get(objectName(node) ?? "") === "Effect" && effectsOfOptions.has(memberName(node) ?? "")) ||
  (modules.get(objectName(node) ?? "") === "Stream" && memberName(node) === "runHead")

const rule: CreateRule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Name a binding that holds an Option `maybeX` (name-option-bindings-maybe).",
      url: "https://github.com/devinjameson/effect-traits/blob/main/.agents/traits/name-option-bindings-maybe.md"
    }
  },
  create: (context) => {
    const modules = effectModulesOf(context.sourceCode.ast)
    return {
      VariableDeclarator: (node) => {
        if (node.id.type !== "Identifier" || /^maybe[A-Z]/.test(node.id.name)) return
        if (!answersOption(modules, node.init)) return
        context.report({
          node: node.id,
          message:
            `\`${node.id.name}\` holds an Option: name it \`maybe…\` after the value it may hold (name-option-bindings-maybe).`
        })
      }
    }
  }
}

export default rule

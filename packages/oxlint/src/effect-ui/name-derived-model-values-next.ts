import type { Context, CreateRule, ESTree } from "@oxlint/plugins"
import { isFunction, propertyKey, returnedBy, variableOf } from "../source.ts"

type Node = ESTree.Node

const isUpdateContext = (node: Node | undefined) => node?.type === "Identifier" && node.name === "$"

const isInUpdateHandler = (node: Node): boolean => {
  for (let current = node.parent; current; current = current.parent) {
    if (isFunction(current) && "params" in current && isUpdateContext(current.params[0])) return true
  }
  return false
}

/** Whether a reference is the value of the field: `slides: updatedSlides` or `slides: () => updatedSlides`. */
const replaces = (reference: Node, field: string): boolean => {
  const holder = reference.parent && returnedBy(reference.parent) === reference ? reference.parent : reference
  const property = holder.parent
  return property?.type === "Property" && property.value === holder && propertyKey(property) === field
}

const isReplacement = (context: Context, name: ESTree.BindingIdentifier, field: string) =>
  variableOf(context, name, name.name)?.references.some(({ identifier }) => replaces(identifier, field)) ?? false

const rule: CreateRule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Name a field's computed replacement `nextX` in an `update` handler (name-derived-model-values-next).",
      url: "https://github.com/devinjameson/effect-traits/blob/main/.agents/traits/name-derived-model-values-next.md"
    }
  },
  create: (context) => ({
    VariableDeclarator: (node) => {
      if (node.id.type !== "Identifier") return
      const noun = /^(?:new|updated)([A-Z].*)$/.exec(node.id.name)?.[1]
      if (noun === undefined || !isInUpdateHandler(node)) return
      // `newPost` may be a thing just made. Only a value assigned to the field of its name replaces one.
      if (!isReplacement(context, node.id, `${noun[0]!.toLowerCase()}${noun.slice(1)}`)) return
      context.report({
        node: node.id,
        message: `Name this replacement \`next${noun}\` instead of \`${node.id.name}\` (name-derived-model-values-next).`
      })
    }
  })
}

export default rule

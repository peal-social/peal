import type { CreateRule, ESTree } from "@oxlint/plugins"

const viewTypeOf = ({ typeName }: ESTree.TSTypeReference): string | undefined =>
  typeName.type === "TSQualifiedName" && typeName.left.type === "Identifier" && typeName.left.name === "View"
    ? typeName.right.name
    : undefined

// `C extends View.Children<Message>` only bounds a parameter. The caller's own children, and what they need, fill it.
const isBound = (node: ESTree.TSTypeReference) =>
  (node.parent?.type === "TSTypeParameter" && node.parent.constraint === node) ||
  (node.parent?.type === "TSConditionalType" && node.parent.extendsType === node)

const rule: CreateRule = {
  meta: {
    type: "problem",
    docs: {
      description: "Carry a view's requirements instead of erasing them with `any` (carry-requirements-through-view-helpers).",
      url:
        "https://github.com/devinjameson/effect-traits/blob/main/.agents/traits/carry-requirements-through-view-helpers.md"
    }
  },
  create: (context) => ({
    TSTypeReference: (node) => {
      const type = viewTypeOf(node)
      if (type !== "Children" && type !== "Content") return
      const parameters = node.typeArguments?.params ?? []
      const erases = parameters.some((parameter) => parameter.type === "TSAnyKeyword") ||
        // The requirements of `Children` default to `any`.
        (type === "Children" && parameters.length === 1 && !isBound(node))
      if (!erases) return
      context.report({
        node,
        message:
          `This \`View.${type}\` erases what its content requires; take \`R = never\` and write \`View.${type}<Message, R>\` (carry-requirements-through-view-helpers).`
      })
    }
  })
}

export default rule

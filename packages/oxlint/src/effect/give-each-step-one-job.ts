import type { CreateRule, ESTree } from "@oxlint/plugins"
import { isEmptyArray, isSingletonArray, memberName, returnedBy } from "../source.ts"

/** Whether one branch keeps an item as `[x]` and the other drops it as `[]`. */
const keepsOrDrops = ({ alternate, consequent }: ESTree.ConditionalExpression): boolean =>
  (isSingletonArray(consequent) && isEmptyArray(alternate)) || (isEmptyArray(consequent) && isSingletonArray(alternate))

const rule: CreateRule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Filter and then map instead of answering `[x]` or `[]` from a `flatMap` (give-each-step-one-job).",
      url: "https://github.com/devinjameson/effect-traits/blob/main/.agents/traits/give-each-step-one-job.md"
    }
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (memberName(node.callee) !== "flatMap") return
      const callback = node.arguments.at(-1)
      // A callback that reads the index cannot run after a filter, which renumbers the items.
      if (callback?.type !== "ArrowFunctionExpression" || callback.params.length > 1) return
      const result = returnedBy(callback)
      if (result?.type !== "ConditionalExpression" || !keepsOrDrops(result)) return
      context.report({
        node: result,
        message:
          "This `flatMap` filters and transforms at once; pipe the list to Effect's `Array.filter` and then `Array.map`, with a type guard as the filter when the type narrows (give-each-step-one-job)."
      })
    }
  })
}

export default rule

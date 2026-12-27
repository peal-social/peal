import type { CreateRule, ESTree } from "@oxlint/plugins"
import { declaredNameOf } from "../source.ts"

const rule: CreateRule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Name a function that takes the view helper `h` in lowerCamelCase (reserve-pascal-case-for-components).",
      url: "https://github.com/devinjameson/effect-traits/blob/main/.agents/traits/reserve-pascal-case-for-components.md"
    }
  },
  create: (context) => {
    // A component is what `make` answers, so a function under a PascalCase name is never one.
    const check = (fn: ESTree.Function | ESTree.ArrowFunctionExpression) => {
      const name = declaredNameOf(fn)
      const first = fn.params[0]
      if (name === undefined || !/^[A-Z]/.test(name.name)) return
      if (first?.type !== "Identifier" || first.name !== "h") return
      context.report({
        node: name,
        message:
          `\`${name.name}\` is a view helper, not a component: name it \`${name.name[0]!.toLowerCase()}${name.name.slice(1)}\` (reserve-pascal-case-for-components).`
      })
    }
    return { ArrowFunctionExpression: check, FunctionDeclaration: check, FunctionExpression: check }
  }
}

export default rule

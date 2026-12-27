import type { Context, CreateRule, Definition, ESTree, Fixer, Scope, Variable } from "@oxlint/plugins"

const bindings = new Set(["Variable", "Parameter", "CatchClause"])

// Abbreviations that always stand for a longer word here, each with the word, or the words when it stands for several.
// `id`, `url`, `key`, `params`, `props` and `auth` are established terms. `prev`, `acc`, `seq` and `fn` are left to review.
const abbreviations: ReadonlyMap<string, readonly [string, ...ReadonlyArray<string>]> = new Map([
  ["acct", ["account"]],
  ["cfg", ["config"]],
  ["cmd", ["command"]],
  ["conn", ["connection"]],
  ["creds", ["credentials"]],
  ["ctx", ["context"]],
  ["cur", ["current"]],
  ["curr", ["current"]],
  ["desc", ["description", "descriptor"]],
  ["err", ["error"]],
  ["idx", ["index"]],
  ["opts", ["options"]],
  ["req", ["request"]],
  ["res", ["response", "result"]],
  ["srv", ["server"]],
  ["val", ["value"]],
  ["ws", ["workspace"]]
])

// `{ ctx }` repeats the name of a field someone else may have chosen. `{ ctx: ctx }` and `{ cfg: ctx }` choose one.
const repeatsAField = ({ name }: Definition) => {
  const value = name.parent?.type === "AssignmentPattern" ? name.parent : name
  return value.parent?.type === "Property" && value.parent.shorthand
}

// `x` and `y` side by side are coordinates.
const isCoordinate = (scope: Scope, name: string) =>
  (name === "x" && scope.set.has("y")) || (name === "y" && scope.set.has("x"))

const mentions = (scope: Scope, name: string): boolean =>
  scope.set.has(name) || scope.references.some(({ identifier }) => identifier.name === name) ||
  scope.childScopes.some((child) => mentions(child, name))

/** The edits that rename a local variable, or `undefined` when the new name already means something in its scope. */
const renamed = (variable: Variable, word: string) => {
  const { defs, name, references, scope } = variable
  if (defs.length !== 1 || scope.type === "module" || scope.type === "global" || mentions(scope, word)) return undefined
  const starts = new Map<number, string>()
  for (const identifier of [...defs.map((definition) => definition.name), ...references.map(({ identifier }) => identifier)]) {
    const { parent, range } = identifier as ESTree.Node
    starts.set(range[0], parent?.type === "Property" && parent.shorthand ? `${name}: ${word}` : word)
  }
  // A binding's range holds its type annotation too, so each edit covers only the name.
  return (fixer: Fixer) =>
    [...starts].map(([start, text]) => fixer.replaceTextRange([start, start + name.length], text))
}

const checkLetter = (context: Context, { name, scope }: Variable, definition: Definition) => {
  if (!/^[a-z]$/i.test(name) || isCoordinate(scope, name)) return
  if (definition.type === "Parameter" && name === "h") return
  context.report({
    node: definition.name,
    message: `Spell out what \`${name}\` represents (spell-out-application-names).`
  })
}

const checkAbbreviation = (
  context: Context,
  variable: Variable,
  { definition, words }: { readonly definition: Definition; readonly words: readonly [string, ...ReadonlyArray<string>] }
) => {
  if (repeatsAField(definition)) return
  const fix = words.length === 1 ? renamed(variable, words[0]) : undefined
  context.report({
    node: definition.name,
    message: `Write ${words.map((word) => `\`${word}\``).join(" or ")}, or what it stands for here, instead of \`${variable.name}\` (spell-out-application-names).`,
    ...(fix && { suggest: [{ desc: `Rename it to \`${words[0]}\`.`, fix }] })
  })
}

const checkName = (context: Context, variable: Variable) => {
  const words = abbreviations.get(variable.name)
  for (const definition of variable.defs) {
    if (!bindings.has(definition.type)) continue
    if (words === undefined) checkLetter(context, variable, definition)
    else checkAbbreviation(context, variable, { definition, words })
  }
}

const rule: CreateRule = {
  meta: {
    type: "suggestion",
    hasSuggestions: true,
    docs: {
      description: "Spell out single-letter and abbreviated variables and parameters (spell-out-application-names).",
      url: "https://github.com/devinjameson/effect-traits/blob/main/oxlint/effect/spell-out-application-names.md"
    }
  },
  create: (context) => ({
    Program: () => {
      for (const scope of context.sourceCode.scopeManager.scopes) {
        for (const variable of scope.variables) checkName(context, variable)
      }
    }
  })
}

export default rule

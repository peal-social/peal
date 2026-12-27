import type { Plugin } from "@oxlint/plugins"
import dispatchUnionsExhaustively from "./effect/dispatch-unions-exhaustively.ts"
import keepEffectImportNames from "./effect/keep-effect-import-names.ts"
import separateYieldsFromTheReturn from "./effect/separate-yields-from-the-return.ts"
import useNamedCombinators from "./effect/use-named-combinators.ts"

const plugin: Plugin = {
  meta: { name: "effect" },
  rules: {
    "dispatch-unions-exhaustively": dispatchUnionsExhaustively,
    "keep-effect-import-names": keepEffectImportNames,
    "separate-yields-from-the-return": separateYieldsFromTheReturn,
    "use-named-combinators": useNamedCombinators
  }
}

export default plugin

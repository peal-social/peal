import type { Plugin } from "@oxlint/plugins"
import dispatchUnionsExhaustively from "./effect/dispatch-unions-exhaustively.ts"
import giveEachStepOneJob from "./effect/give-each-step-one-job.ts"
import keepEffectImportNames from "./effect/keep-effect-import-names.ts"
import nameOptionBindingsMaybe from "./effect/name-option-bindings-maybe.ts"
import nameParametersWithAnObject from "./effect/name-parameters-with-an-object.ts"
import preferEffectArrayHelpers from "./effect/prefer-effect-array-helpers.ts"
import separateTopLevelDefinitions from "./effect/separate-top-level-definitions.ts"
import separateYieldsFromTheReturn from "./effect/separate-yields-from-the-return.ts"
import spellOutApplicationNames from "./effect/spell-out-application-names.ts"
import useNamedCombinators from "./effect/use-named-combinators.ts"

const plugin: Plugin = {
  meta: { name: "effect" },
  rules: {
    "dispatch-unions-exhaustively": dispatchUnionsExhaustively,
    "give-each-step-one-job": giveEachStepOneJob,
    "keep-effect-import-names": keepEffectImportNames,
    "name-option-bindings-maybe": nameOptionBindingsMaybe,
    "name-parameters-with-an-object": nameParametersWithAnObject,
    "prefer-effect-array-helpers": preferEffectArrayHelpers,
    "separate-top-level-definitions": separateTopLevelDefinitions,
    "separate-yields-from-the-return": separateYieldsFromTheReturn,
    "spell-out-application-names": spellOutApplicationNames,
    "use-named-combinators": useNamedCombinators
  }
}

export default plugin

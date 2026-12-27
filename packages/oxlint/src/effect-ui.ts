import type { Plugin } from "@oxlint/plugins"
import carryRequirementsThroughViewHelpers from "./effect-ui/carry-requirements-through-view-helpers.ts"
import nameDerivedModelValuesNext from "./effect-ui/name-derived-model-values-next.ts"
import nameTestHarnessesByKind from "./effect-ui/name-test-harnesses-by-kind.ts"
import renderOptionalChildrenWithAnd from "./effect-ui/render-optional-children-with-and.ts"
import reservePascalCaseForComponents from "./effect-ui/reserve-pascal-case-for-components.ts"
import separateUpdateHandlers from "./effect-ui/separate-update-handlers.ts"
import useNullForAModelWithoutState from "./effect-ui/use-null-for-a-model-without-state.ts"

const plugin: Plugin = {
  meta: { name: "effect-ui" },
  rules: {
    "carry-requirements-through-view-helpers": carryRequirementsThroughViewHelpers,
    "name-derived-model-values-next": nameDerivedModelValuesNext,
    "name-test-harnesses-by-kind": nameTestHarnessesByKind,
    "render-optional-children-with-and": renderOptionalChildrenWithAnd,
    "reserve-pascal-case-for-components": reservePascalCaseForComponents,
    "separate-update-handlers": separateUpdateHandlers,
    "use-null-for-a-model-without-state": useNullForAModelWithoutState
  }
}

export default plugin

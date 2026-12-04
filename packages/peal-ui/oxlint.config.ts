import { defineConfig } from "oxlint";
import react from "ultracite/oxlint/react";
import shadcn from "ultracite/oxlint/shadcn";

import root from "../../oxlint.config.ts";

// Oxlint lints each file with its nearest config alone, so this extends the
// root config and repeats the properties that extends doesn't carry over.
export default defineConfig({
  env: root.env ?? {},
  extends: [root, react, shadcn],
  ignorePatterns: root.ignorePatterns ?? [],
  jsPlugins: shadcn.jsPlugins ?? [],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        paths: [
          {
            name: "@base-ui/react",
            message: "Use @ui-sdk/react primitives, not @base-ui/react.",
          },
          {
            name: "@ui-sdk/core/web.css",
            message:
              "Do not import @ui-sdk/core/web.css; peal-ui styles come from tokens.css and recipes.",
          },
        ],
      },
    ],
  },
  overrides: [
    {
      // The shadcn preset frees `components/ui/**`; here the components sit
      // in src/components, their shared recipes in src/recipes, and the
      // Effect UI bindings in src/effect. They own their appearance, so they
      // may restyle each other and use structural arbitrary values.
      files: ["src/components/**", "src/recipes/**", "src/effect/**"],
      rules: {
        "shadcn/no-arbitrary-values": "off",
        "shadcn/no-restyle": "off",
        "shadcn/require-static-classes": "off",
      },
    },
    {
      // Recipes stay framework-agnostic so both React and Effect UI consume them.
      files: ["src/recipes/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "react",
                message:
                  "src/recipes/* must stay framework-agnostic (no React).",
              },
              {
                name: "react-dom",
                message:
                  "src/recipes/* must stay framework-agnostic (no React DOM).",
              },
              {
                name: "@base-ui/react",
                message: "Use @ui-sdk/react primitives, not @base-ui/react.",
              },
              {
                name: "@ui-sdk/core/web.css",
                message: "Do not import @ui-sdk/core/web.css.",
              },
            ],
            patterns: [
              {
                group: ["effect/ui", "effect/ui/*"],
                message:
                  "src/recipes/* must stay framework-agnostic (no effect/ui).",
              },
            ],
          },
        ],
      },
    },
  ],
});

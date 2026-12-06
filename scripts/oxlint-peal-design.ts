// Custom Oxlint JS plugin enforcing Peal's design-system and Effect UI
// invariants across plain TypeScript Effect UI packages (`peal-ui`, `peal-web`).
//
// Registered in `oxlint.effect.config.ts` and executed inside `bun run check`
// (`--deny-warnings`, zero inline lint suppressions).
import { Schema } from "effect";

const isString = Schema.is(Schema.String);

const RAW_HEX_PATTERN = /(?<!&)#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/u;

const DARK_VARIANT_PATTERN = /(?:^|\s)dark:[a-z0-9-[\]]/u;

const ARBITRARY_COLOR_PATTERN =
  /\b(?:bg|text|border|ring|outline|fill|stroke)-\[#[^\]]+\]/u;

const ARBITRARY_SPACING_SIZE_PATTERN =
  /\b(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|w|h)-\[[^\]]+\]/u;

const HEX_ALLOWLIST = new Set([
  "peal-mark.ts",
  "brand-mark.ts",
  "design-tokens.ts",
]);

interface AstNode {
  readonly type?: string;
  readonly name?: string;
  readonly value?: unknown;
  readonly object?: AstNode;
  readonly property?: AstNode;
}

interface TemplateElementNode extends AstNode {
  readonly value?: {
    readonly cooked?: string | null;
    readonly raw?: string;
  };
}

interface RuleContext {
  readonly filename?: string;
  readonly report: (descriptor: {
    readonly node: AstNode;
    readonly message: string;
  }) => void;
}

const normalizePath = (filename: string): string =>
  filename.replaceAll("\\", "/");

const basenameOf = (filename: string): string =>
  normalizePath(filename).split("/").pop() ?? "";

const isUiViewFile = (filename: string): boolean => {
  const norm = normalizePath(filename);

  if (norm.includes("/test/") || norm.endsWith(".test.ts")) {
    return false;
  }

  return (
    norm.includes("/packages/peal-ui/src/effect/") ||
    norm.includes("/packages/peal-web/src/pages/") ||
    norm.endsWith("/packages/peal-web/src/App.ts")
  );
};

const isStrictLayoutFile = (filename: string): boolean => {
  const norm = normalizePath(filename);

  if (norm.includes("/test/") || norm.endsWith(".test.ts")) {
    return false;
  }

  return (
    norm.includes("/packages/peal-web/src/pages/") ||
    norm.includes("/packages/peal-ui/src/effect/primitives/") ||
    norm.includes("/packages/peal-ui/src/effect/overlays/") ||
    norm.includes("/packages/peal-ui/src/effect/workspace/") ||
    norm.includes("/packages/peal-ui/src/effect/keyboard/")
  );
};

const checkText = (context: RuleContext, node: AstNode, text: string): void => {
  const filename = context.filename ?? "";

  if (!isUiViewFile(filename)) {
    return;
  }

  const base = basenameOf(filename);

  if (!HEX_ALLOWLIST.has(base) && RAW_HEX_PATTERN.test(text)) {
    context.report({
      message:
        "Raw hex color literal in Effect UI code. Use semantic Peal CSS tokens from tokens.css / globals.css.",
      node,
    });
  }

  if (DARK_VARIANT_PATTERN.test(text)) {
    context.report({
      message:
        'Tailwind "dark:" utility class is forbidden. Peal uses token-only dual theming via CSS custom properties.',
      node,
    });
  }

  if (ARBITRARY_COLOR_PATTERN.test(text)) {
    context.report({
      message:
        "Arbitrary hex Tailwind utility (e.g. bg-[#...], text-[#...]) is forbidden. Use semantic Peal color tokens.",
      node,
    });
  }

  if (
    isStrictLayoutFile(filename) &&
    ARBITRARY_SPACING_SIZE_PATTERN.test(text)
  ) {
    context.report({
      message:
        "Arbitrary Tailwind spacing/sizing bracket (e.g. p-[...], w-[...], h-[...]) is forbidden. Use theme scale utilities or workspace CSS variables.",
      node,
    });
  }
};

const plugin = {
  meta: {
    name: "peal-design",
  },
  rules: {
    "no-async-result-match": {
      create(context: RuleContext) {
        const filename = normalizePath(context.filename ?? "");

        const active =
          !filename.includes("/test/") &&
          filename.includes("/packages/peal-web/src/");

        if (!active) {
          return {};
        }

        return {
          MemberExpression(node: AstNode) {
            if (
              node.object?.type === "Identifier" &&
              node.object.name === "AsyncResult" &&
              node.property?.type === "Identifier" &&
              node.property.name === "match"
            ) {
              context.report({
                message:
                  "Use Option.match(AsyncResult.value(...)) instead of AsyncResult.match so previousSuccess survives transient stream drops.",
                node,
              });
            }
          },
        };
      },
      meta: {
        docs: {
          description:
            "Forbid AsyncResult.match in peal-web views; read live Views via Option.match(AsyncResult.value(...)) so previousSuccess survives transient drops.",
        },
        schema: [],
        type: "problem",
      },
    },
    "no-design-drift": {
      create(context: RuleContext) {
        return {
          Literal(node: AstNode) {
            if (isString(node.value)) {
              checkText(context, node, node.value);
            }
          },
          TemplateElement(node: TemplateElementNode) {
            const raw = node.value?.cooked ?? node.value?.raw ?? "";

            if (raw.length > 0) {
              checkText(context, node, raw);
            }
          },
        };
      },
      meta: {
        docs: {
          description:
            "Forbid raw hex colors, dark: variants, and arbitrary Tailwind color/spacing/sizing brackets in Peal Effect UI files.",
        },
        schema: [],
        type: "problem",
      },
    },
    "no-location-assign": {
      create(context: RuleContext) {
        const filename = normalizePath(context.filename ?? "");

        const active =
          !filename.includes("/test/") &&
          (filename.includes("/packages/peal-web/src/pages/") ||
            filename.endsWith("/packages/peal-web/src/App.ts"));

        if (!active) {
          return {};
        }

        return {
          MemberExpression(node: AstNode) {
            if (
              node.property?.type === "Identifier" &&
              node.property.name === "assign" &&
              node.object?.type === "MemberExpression" &&
              node.object.property?.type === "Identifier" &&
              node.object.property.name === "location"
            ) {
              context.report({
                message:
                  "Avoid location.assign in workspace UI; use Router.push(AppRoute, ...) for SPA navigation.",
                node,
              });
            }
          },
        };
      },
      meta: {
        docs: {
          description:
            "Forbid window.location.assign in peal-web pages and App.ts; use Router.push(AppRoute, ...) for SPA navigation.",
        },
        schema: [],
        type: "problem",
      },
    },
  },
};

export default plugin;

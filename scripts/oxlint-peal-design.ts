// Custom Oxlint JS plugin enforcing Peal's Effect idioms (`alchemyPackages`)
// and Effect UI design-system invariants (`peal-ui`, `peal-web`).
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

const EFFECT_GLOBAL_NAMES = new Set([
  "Array",
  "BigInt",
  "Boolean",
  "Function",
  "Iterable",
  "Number",
  "Record",
  "RegExp",
  "Request",
  "String",
  "Symbol",
]);

const JS_RUNTIME_GLOBALS = new Set([
  "Array",
  "BigInt",
  "Boolean",
  "Function",
  "Number",
  "RegExp",
  "Request",
  "String",
  "Symbol",
]);

const globalHintFor = (name: string): string =>
  JS_RUNTIME_GLOBALS.has(name)
    ? ` Use globalThis.${name} when the JS built-in is also needed.`
    : "";

const EFFECT_SUBMODULE_PATTERN = /^effect\/(?<module>[A-Z][A-Za-z0-9]+)$/u;

interface TemplateElementValue {
  readonly cooked?: string | null;
  readonly raw?: string;
}

type AstNodeValue =
  | AstNode
  | TemplateElementValue
  | string
  | number
  | boolean
  | null
  | undefined;

interface AstNode {
  readonly arguments?: readonly AstNode[];
  readonly callee?: AstNode;
  readonly computed?: boolean;
  readonly imported?: AstNode;
  readonly key?: AstNode;
  readonly local?: AstNode;
  readonly name?: string;
  readonly object?: AstNode;
  readonly properties?: readonly AstNode[];
  readonly property?: AstNode;
  readonly source?: AstNode;
  readonly specifiers?: readonly AstNode[];
  readonly type?: string;
  readonly value?: AstNodeValue;
}

interface TemplateElementNode extends AstNode {
  readonly value?: TemplateElementValue;
}

interface RuleContext {
  readonly filename?: string;
  readonly report: (descriptor: {
    readonly message: string;
    readonly node: AstNode;
  }) => void;
}

const isAstNode = (value: AstNodeValue): value is AstNode =>
  value !== null && typeof value === "object" && "type" in value;

const isEffectUiPackageFile = (filename: string): boolean => {
  const norm = normalizePath(filename);

  return (
    norm.includes("/packages/peal-ui/") ||
    norm.includes("/packages/peal-web/") ||
    norm.startsWith("packages/peal-ui/") ||
    norm.startsWith("packages/peal-web/")
  );
};

const findNamedProperty = (
  objectNode: AstNode,
  name: string
): AstNode | undefined =>
  objectNode.properties?.find(
    (prop) =>
      prop.type === "Property" &&
      prop.computed !== true &&
      prop.key?.type === "Identifier" &&
      prop.key.name === name
  );

const importedNameOf = (imported: AstNode | undefined): string | undefined => {
  if (imported?.type === "Identifier") {
    return imported.name;
  }

  if (imported?.type === "Literal" && isString(imported.value)) {
    return imported.value;
  }

  return undefined;
};

const checkRootEffectImport = (context: RuleContext, node: AstNode): void => {
  for (const specifier of node.specifiers ?? []) {
    const importedName = importedNameOf(specifier.imported);

    const localName =
      specifier.local?.type === "Identifier" ? specifier.local.name : undefined;

    if (
      specifier.type === "ImportSpecifier" &&
      importedName !== undefined &&
      localName !== undefined &&
      EFFECT_GLOBAL_NAMES.has(importedName) &&
      localName !== importedName
    ) {
      context.report({
        message: `Keep Effect's canonical import name "${importedName}" instead of aliasing it as "${localName}".${globalHintFor(importedName)}`,
        node: specifier,
      });
    }
  }
};

const checkSubmoduleEffectImport = (
  context: RuleContext,
  node: AstNode,
  sourceName: string
): void => {
  const moduleName =
    EFFECT_SUBMODULE_PATTERN.exec(sourceName)?.groups?.["module"];

  if (moduleName === undefined || !EFFECT_GLOBAL_NAMES.has(moduleName)) {
    return;
  }

  for (const specifier of node.specifiers ?? []) {
    const localName =
      specifier.local?.type === "Identifier" ? specifier.local.name : undefined;

    if (
      specifier.type === "ImportNamespaceSpecifier" &&
      localName !== undefined &&
      localName !== moduleName
    ) {
      context.report({
        message: `Keep Effect's canonical namespace name "${moduleName}" for "${sourceName}" instead of aliasing it as "${localName}".${globalHintFor(moduleName)}`,
        node: specifier,
      });
    }
  }
};

const isEmptySchemaStruct = (value: AstNodeValue): boolean => {
  if (!isAstNode(value) || value.type !== "CallExpression") {
    return false;
  }

  const { arguments: args, callee } = value;

  if (
    callee?.type !== "MemberExpression" ||
    callee.computed === true ||
    callee.object?.type !== "Identifier" ||
    callee.object.name !== "Schema" ||
    callee.property?.type !== "Identifier" ||
    callee.property.name !== "Struct"
  ) {
    return false;
  }

  const firstArg = args?.[0];

  return (
    args?.length === 1 &&
    firstArg?.type === "ObjectExpression" &&
    (firstArg.properties?.length ?? 0) === 0
  );
};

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
    "keep-effect-import-names": {
      create(context: RuleContext) {
        return {
          ImportDeclaration(node: AstNode) {
            const sourceName = isString(node.source?.value)
              ? node.source.value
              : "";

            if (sourceName === "effect") {
              checkRootEffectImport(context, node);

              return;
            }

            checkSubmoduleEffectImport(context, node, sourceName);
          },
        };
      },
      meta: {
        docs: {
          description:
            "Keep canonical Effect module names (Array, String, Number, Record, etc.) instead of aliasing them as Arr/Str/Num; use globalThis.* for JS built-ins.",
        },
        schema: [],
        type: "suggestion",
      },
    },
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
    "use-null-for-empty-model": {
      create(context: RuleContext) {
        if (!isEffectUiPackageFile(context.filename ?? "")) {
          return {};
        }

        return {
          CallExpression(node: AstNode) {
            if (
              node.callee?.type !== "MemberExpression" ||
              node.callee.computed === true ||
              node.callee.property?.type !== "Identifier" ||
              (node.callee.property.name !== "component" &&
                node.callee.property.name !== "define")
            ) {
              return;
            }

            const config = node.arguments?.[0];

            if (config?.type !== "ObjectExpression") {
              return;
            }

            const modelProp = findNamedProperty(config, "model");

            if (
              modelProp !== undefined &&
              isEmptySchemaStruct(modelProp.value)
            ) {
              context.report({
                message:
                  "Use Schema.Null instead of Schema.Struct({}) for stateless Effect UI components (with init: () => null).",
                node: modelProp,
              });
            }
          },
        };
      },
      meta: {
        docs: {
          description:
            "Require model: Schema.Null instead of model: Schema.Struct({}) for stateless Effect UI components.",
        },
        schema: [],
        type: "suggestion",
      },
    },
  },
};

export default plugin;

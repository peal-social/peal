import type { CodeTheme } from "blume/markdown";

// Peal's Shiki theme (DESIGN.md, Code syntax), matching
// `packages/peal-site/src/code/theme.ts`: every scope maps onto `peal-ui`'s
// `--code-*` CSS variables rather than literal hex values, so `tokens.css`
// stays the single source of truth across light and dark modes with >= 4.5:1
// WCAG AA contrast on `--code-background`. Nothing bold or italic.

type CodeTokenKind =
  | "comment"
  | "constant"
  | "deleted"
  | "keyword"
  | "punctuation"
  | "string"
  | "type";

const colour = (name: CodeTokenKind | "background" | "foreground"): string =>
  `var(--code-${name})`;

const scopes: Readonly<Record<CodeTokenKind, readonly string[]>> = {
  comment: [
    "comment",
    "punctuation.definition.comment",
    "string.quoted.docstring",
  ],
  constant: [
    "constant.numeric",
    "constant.language",
    "constant.character",
    "support.constant",
    "variable.language.this",
    "variable.language.self",
    "variable.language.super",
  ],
  deleted: ["invalid", "markup.deleted", "punctuation.definition.deleted"],
  keyword: [
    "keyword",
    "keyword.operator.new",
    "keyword.operator.expression",
    "keyword.operator.word",
    "storage",
    "storage.type.function",
    "storage.modifier",
    "support.type.property-name.json",
    "punctuation.support.type.property-name",
    "variable.other.normal.shell",
    "constant.other.option",
    "entity.name.tag",
  ],
  punctuation: [
    "punctuation",
    "keyword.operator",
    "meta.brace",
    "punctuation.definition.template-expression",
    "punctuation.separator.key-value",
    "constant.character.escape.line-continuation",
  ],
  string: [
    "string",
    "punctuation.definition.string",
    "string.quoted",
    "string.template",
  ],
  type: [
    "entity.name.type",
    "entity.name.class",
    "entity.other.inherited-class",
    "support.class",
    "support.type",
    "storage.type.java",
    "storage.type.generic.java",
    "storage.type.object.array.java",
    "storage.type.cs",
    "entity.name.type.rust",
  ],
};

// Names that read as plain text, though their grammar files them under a kind:
// a Java import's package path, a shell command's bare arguments.
const plain = [
  "storage.modifier.import.java",
  "storage.modifier.package.java",
  "string.unquoted.argument",
];

const buildPealCodeTheme = (
  name: string,
  type: "dark" | "light"
): CodeTheme => ({
  colors: {
    "editor.background": colour("background"),
    "editor.foreground": colour("foreground"),
  },
  name,
  settings: [
    {
      settings: {
        background: colour("background"),
        foreground: colour("foreground"),
      },
    },
    ...Object.entries(scopes).map(([kind, scope]) => ({
      scope: [...scope],
      settings: { foreground: `var(--code-${kind})` },
    })),
    { scope: plain, settings: { foreground: colour("foreground") } },
  ],
  type,
});

/** Light-mode Shiki theme registration driven by `--code-*` CSS variables. */
export const pealLightCodeTheme: CodeTheme = buildPealCodeTheme(
  "peal-light",
  "light"
);

/** Dark-mode Shiki theme registration driven by `--code-*` CSS variables. */
export const pealDarkCodeTheme: CodeTheme = buildPealCodeTheme(
  "peal-dark",
  "dark"
);

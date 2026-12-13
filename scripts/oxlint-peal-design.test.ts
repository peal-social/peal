import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Schema } from "effect";

const repoRoot = path.join(import.meta.dirname, "..");

const DiagnosticSchema = Schema.Struct({
  code: Schema.String,
  filename: Schema.String,
  message: Schema.String,
});

const OxlintOutputSchema = Schema.Struct({
  diagnostics: Schema.Array(DiagnosticSchema),
});

const decodeOutput = Schema.decodeUnknownSync(
  Schema.fromJsonString(OxlintOutputSchema)
);

const lintFiles = (files: Readonly<Record<string, string>>) => {
  const dir = mkdtempSync(path.join(tmpdir(), "peal-design-test-"));

  try {
    const configPath = path.join(dir, "oxlint.config.json");
    const pluginPath = path.join(repoRoot, "scripts/oxlint-peal-design.ts");

    writeFileSync(
      configPath,
      JSON.stringify({
        jsPlugins: [pluginPath],
        rules: {
          "peal-design/keep-effect-import-names": "error",
          "peal-design/use-null-for-empty-model": "error",
        },
      })
    );

    const paths: string[] = [];

    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(dir, relPath);

      mkdirSync(path.dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content);
      paths.push(fullPath);
    }

    const result = Bun.spawnSync(
      [
        path.join(repoRoot, "node_modules/.bin/oxlint"),
        "-c",
        configPath,
        "--format",
        "json",
        ...paths,
      ],
      { cwd: dir, stderr: "pipe", stdout: "pipe" }
    );

    return decodeOutput(result.stdout.toString()).diagnostics;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

describe("peal-design custom Effect & Effect UI lint rules", () => {
  it("flags aliased Effect global-named imports and allows canonical names", () => {
    const diagnostics = lintFiles({
      "packages/peal-web/src/imports.ts": [
        'import { Array as Arr, Effect } from "effect";',
        'import * as Str from "effect/String";',
        'import { Array, Number } from "effect";',
        'import * as Record from "effect/Record";',
        'import { Option as Opt } from "effect";',
        "export const keep = [Arr, Effect, Str, Array, Number, Record, Opt];",
      ].join("\n"),
    });

    const codes = diagnostics.map((item) => item.code);

    expect(codes).toEqual([
      "peal-design(keep-effect-import-names)",
      "peal-design(keep-effect-import-names)",
    ]);
  });

  it("flags model: Schema.Struct({}) on Effect UI components and allows Schema.Null or non-empty structs", () => {
    const diagnostics = lintFiles({
      "packages/peal-server/src/schema.ts": [
        'import { Schema } from "effect";',
        "export const payload = Schema.Struct({ model: Schema.Struct({}) });",
      ].join("\n"),
      "packages/peal-ui/src/define-example.ts": [
        'import { Schema } from "effect";',
        "declare const Component: { define: (cfg: unknown) => void };",
        'Component.define({ name: "BadDefine", model: Schema.Struct({}) });',
      ].join("\n"),
      "packages/peal-web/src/components.ts": [
        'import { Schema } from "effect";',
        "declare const Html: { component: (cfg: unknown) => void };",
        'Html.component({ name: "Bad", model: Schema.Struct({}) });',
        'Html.component({ name: "GoodNull", model: Schema.Null });',
        'Html.component({ name: "GoodState", model: Schema.Struct({ open: Schema.Boolean }) });',
        "export const nonComponent = { model: Schema.Struct({}) };",
      ].join("\n"),
    });

    expect(diagnostics.map((item) => item.code)).toEqual([
      "peal-design(use-null-for-empty-model)",
      "peal-design(use-null-for-empty-model)",
    ]);
  });
});

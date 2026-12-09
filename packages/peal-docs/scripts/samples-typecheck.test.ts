// The docs' TypeScript samples that use the SDK compile against it: each
// `ts` block that imports `@peal-social/sdk`, on a docs page or in either
// README, is written to a folder of its own and type-checked with the
// SDK's sources standing for the package. A sample that imports a package
// the docs do not install (a web framework) is left out.
import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { sdkSamples } from "./lib/overlays.ts";
import { blocksOf } from "./samples.ts";

const packages = path.join(import.meta.dirname, "..", "..");
const repository = path.join(packages, "..");
const docs = path.join(import.meta.dirname, "..", "docs");

const sources = async (): Promise<readonly string[]> => {
  const entries = await readdir(docs, { recursive: true });

  return [
    ...entries
      .filter((file) => file.endsWith(".mdx"))
      .map((file) => path.join(docs, file)),
    path.join(repository, "README.md"),
    path.join(packages, "peal-sdk", "README.md"),
  ];
};

const imported = (body: string): readonly string[] =>
  [...body.matchAll(/\bfrom\s+"(?<name>[^"]+)"/gu)].map(
    (match) => match.groups?.["name"] ?? ""
  );

// What a sample may import: the SDK and Node.js's own modules.
const checkable = (body: string): boolean => {
  const names = imported(body);

  return (
    names.includes("@peal-social/sdk") &&
    names.every(
      (name) => name === "@peal-social/sdk" || name.startsWith("node:")
    )
  );
};

const files = await sources();

const samples = await Promise.all(
  files.map(async (file) => {
    const text = await Bun.file(file).text();

    return blocksOf(text)
      .filter(
        ({ body, language }) =>
          (language === "ts" || language === "typescript") && checkable(body)
      )
      .map(({ body }, index) => ({
        body,
        name: `${path.relative(repository, file).replaceAll(/[^\w]+/gu, "_")}_${String(index)}.ts`,
      }));
  })
).then((each) => each.flat());

const generatedSamples = sdkSamples().map(({ operationId, source }) => ({
  body: source,
  name: `overlay_${operationId.replaceAll(/[^\w]+/gu, "_")}.ts`,
}));

const allSamples = [...samples, ...generatedSamples];

describe("the docs' TypeScript samples", () => {
  it("compile against the SDK", () => {
    expect(samples.length).toBeGreaterThan(20);
    expect(generatedSamples.length).toBeGreaterThanOrEqual(400);

    const folder = mkdtempSync(path.join(tmpdir(), "peal-docs-samples-"));

    try {
      for (const { body, name } of allSamples) {
        writeFileSync(path.join(folder, name), body);
      }

      writeFileSync(
        path.join(folder, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            allowImportingTsExtensions: true,
            lib: ["ES2022", "DOM", "DOM.Iterable"],
            module: "preserve",
            moduleResolution: "bundler",
            noEmit: true,
            noUncheckedIndexedAccess: true,
            paths: {
              "@peal-social/sdk": [
                path.join(packages, "peal-sdk", "src", "index.ts"),
              ],
            },
            skipLibCheck: true,
            strict: true,
            target: "ES2022",
            typeRoots: [path.join(repository, "node_modules", "@types")],
            types: ["node"],
          },
          include: ["*.ts"],
        })
      );

      const checked = Bun.spawnSync(
        ["bun", "check", "--no-script", "--no-pretty", "-p", folder],
        { stderr: "pipe", stdout: "pipe" }
      );

      const output = `${checked.stdout.toString()}${checked.stderr.toString()}`;

      expect(output).not.toContain("error TS");
      expect(checked.exitCode).toBe(0);
    } finally {
      rmSync(folder, { force: true, recursive: true });
    }
  });
});

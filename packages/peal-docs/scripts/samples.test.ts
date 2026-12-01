// The docs' code samples name only what exists: every function and type a
// TypeScript sample imports from the SDK, every path and method a curl
// sample calls, every `peal` command and flag, and every MCP tool a tab
// names (./samples.ts reads them from each package's generated files).
import { describe, expect, it } from "bun:test";
import { readdir } from "node:fs/promises";
import path from "node:path";

import type { Block } from "./samples.ts";
import {
  blocksOf,
  cliCalls,
  cliCommands,
  curlCalls,
  mcpToolOf,
  mcpTools,
  operations,
  sdkExports,
  sdkImports,
} from "./samples.ts";

const root = path.join(import.meta.dirname, "..", "docs");

const pages = async (): Promise<
  readonly { file: string; blocks: readonly Block[] }[]
> => {
  const entries = await readdir(root, { recursive: true });
  const files = entries.filter((file) => file.endsWith(".mdx"));

  return await Promise.all(
    files.map(async (file) => ({
      blocks: blocksOf(await Bun.file(path.join(root, file)).text()),
      file,
    }))
  );
};

const all = await pages();

const shell = new Set(["bash", "sh", "shell", "zsh"]);

describe("the docs' code samples", () => {
  it("import from the SDK only what it exports", () => {
    const exported = sdkExports();

    const imports = all.flatMap(({ blocks, file }) =>
      blocks
        .filter(
          ({ language }) => language === "ts" || language === "typescript"
        )
        .flatMap(({ body }) => sdkImports(body).map((name) => ({ file, name })))
    );

    expect(imports.length).toBeGreaterThan(10);
    expect(imports.filter(({ name }) => !exported.has(name))).toEqual([]);
  });

  it("call with curl only the public API's operations", () => {
    const known = operations();

    const calls = all.flatMap(({ blocks, file }) =>
      blocks
        .filter(({ language }) => shell.has(language))
        .flatMap(({ body }) =>
          curlCalls(body).map((call) => ({ ...call, file }))
        )
    );

    expect(calls.length).toBeGreaterThan(10);
    expect(
      calls
        .filter(
          ({ method, path: called }) =>
            !known.some(
              (operation) =>
                operation.method === method && operation.pattern.test(called)
            )
        )
        .map(({ file, text }) => `${file}: ${text}`)
    ).toEqual([]);
  });

  it("run only the command line's commands, with their own flags", () => {
    const commands = cliCommands();

    const calls = all.flatMap(({ blocks, file }) =>
      blocks
        .filter(({ language }) => shell.has(language))
        .flatMap(({ body }) =>
          cliCalls(body).map((call) => ({ ...call, file }))
        )
    );

    expect(calls.length).toBeGreaterThan(5);
    expect(
      calls.flatMap(({ command, file, flags, text }) => {
        const known = commands.get(command);

        if (known === undefined) {
          return [`${file}: no command "${command}" in ${text}`];
        }

        return flags
          .filter((flag) => !known.has(flag))
          .map((flag) => `${file}: ${command} has no ${flag}`);
      })
    ).toEqual([]);
  });

  it("name only the MCP tools the server offers", () => {
    const tools = mcpTools();

    const named = all.flatMap(({ blocks, file }) =>
      blocks.flatMap((block) => {
        const tool = mcpToolOf(block);

        return tool === undefined ? [] : [{ file, tool }];
      })
    );

    expect(named.filter(({ tool }) => !tools.has(tool))).toEqual([]);
  });
});

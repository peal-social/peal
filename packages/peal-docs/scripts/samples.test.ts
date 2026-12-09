// The docs' code samples name only what exists: every name a TypeScript
// sample imports from the SDK, every SDK method a page names, every path and method a curl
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
  operationIds,
  operations,
  sdkExports,
  sdkImports,
  sdkMethods,
} from "./samples.ts";

const root = path.join(import.meta.dirname, "..", "docs");

const pages = async (): Promise<
  readonly { file: string; blocks: readonly Block[]; text: string }[]
> => {
  const entries = await readdir(root, { recursive: true });
  const files = entries.filter((file) => file.endsWith(".mdx"));

  return await Promise.all(
    files.map(async (file) => {
      const text = await Bun.file(path.join(root, file)).text();

      return { blocks: blocksOf(text), file, text };
    })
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

  it("name only the SDK methods the client has, one per operation", () => {
    const known = operationIds();
    const groups = new Set([...known].map((id) => id.split(".")[0]));

    const named = all.flatMap(({ file, text }) =>
      sdkMethods(text)
        .filter(({ called, id }) => called || groups.has(id.split(".")[0]))
        .map(({ id }) => ({ file, id }))
    );

    expect(named.length).toBeGreaterThan(20);
    expect(named.filter(({ id }) => !known.has(id))).toEqual([]);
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

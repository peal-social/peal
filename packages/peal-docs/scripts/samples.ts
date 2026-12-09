// What the docs' code samples may name, read from the generated files of
// the packages they describe: what the SDK exports (peal-sdk/src/index.ts)
// and its client's methods, the public API's operations
// (peal-contract/out/openapi.json), the command line's commands and flags
// (peal-cli/out/help.txt) and the MCP tools (peal-mcp/out/tools.json).
// scripts/samples.test.ts checks every page against them.
import { readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

const packages = path.join(import.meta.dirname, "..", "..");

const read = (file: string): string =>
  readFileSync(path.join(packages, file), "utf-8");

/** A fenced block of a page: its language, the rest of its info string, its body. */
export interface Block {
  readonly language: string;
  readonly info: string;
  readonly body: string;
}

const fence =
  /^(?<ticks>`{3,})(?<language>[\w-]*)[^\S\n]*(?<info>[^\n]*)\n(?<body>[\s\S]*?)^\k<ticks>[^\S\n]*$/gmu;

/** Every fenced block of a Markdown text, at the start of a line. */
export const blocksOf = (text: string): readonly Block[] =>
  [...text.matchAll(fence)].map((match) => ({
    body: match.groups?.["body"] ?? "",
    info: (match.groups?.["info"] ?? "").trim(),
    language: match.groups?.["language"] ?? "",
  }));

const listed = (names: string): readonly string[] =>
  names
    .split(",")
    .map(
      (name) =>
        name
          .replace(/^\s*type\s+/u, "")
          .split(/\s+as\s+/u)
          .at(-1)
          ?.trim() ?? ""
    )
    .filter((name) => name !== "");

/**
 * The names `@peal-social/sdk` exports: each name its index lists, and every
 * type of a module it re-exports whole (the generated types).
 */
export const sdkExports = (): ReadonlySet<string> => {
  const index = read("peal-sdk/src/index.ts");

  const named = [
    ...index.matchAll(/^export\s+(?:type\s+)?\{(?<names>[^}]*)\}\s+from/gmu),
  ].flatMap((match) => listed(match.groups?.["names"] ?? ""));

  const whole = [
    ...index.matchAll(
      /^export\s+(?:type\s+)?\*\s+from\s+"\.\/(?<file>[^"]+)"/gmu
    ),
  ].flatMap((match) =>
    [
      ...read(`peal-sdk/src/${match.groups?.["file"] ?? ""}`).matchAll(
        /^export (?:const|type|interface|class|function) (?<name>\w+)/gmu
      ),
    ].map((exported) => exported.groups?.["name"] ?? "")
  );

  return new Set([...named, ...whole]);
};

/** An SDK method a page names, as an operation id (`posts.create`). */
export interface SdkMethod {
  readonly id: string;
  /** Called in a sample (`peal.posts.create(`), or named in prose (`` `peal.posts.create` ``). */
  readonly called: boolean;
}

/**
 * The SDK methods a text names: the client has one method per operation,
 * at its id. A name in prose may also be something else (a log event's
 * `peal.web.release`), so only a call is surely a method.
 */
export const sdkMethods = (text: string): readonly SdkMethod[] =>
  [
    ...text.matchAll(
      /(?<![\w.])peal\.(?<called>[a-zA-Z]\w*\.[a-zA-Z]\w*)\(|`peal\.(?<named>[a-zA-Z][a-zA-Z\d]*\.[a-zA-Z][a-zA-Z\d]*)`/gu
    ),
  ].map((match) => ({
    called: match.groups?.["called"] !== undefined,
    id: match.groups?.["called"] ?? match.groups?.["named"] ?? "",
  }));

/** The names a TypeScript sample imports from `@peal-social/sdk`. */
export const sdkImports = (body: string): readonly string[] =>
  [
    ...body.matchAll(
      /import\s+(?:type\s+)?\{(?<names>[^}]*)\}\s+from\s+"@peal-social\/sdk"/gu
    ),
  ].flatMap((match) =>
    (match.groups?.["names"] ?? "")
      .split(",")
      .map(
        (name) =>
          name
            .replace(/^\s*type\s+/u, "")
            .split(/\s+as\s+/u)[0]
            ?.trim() ?? ""
      )
      .filter((name) => name !== "")
  );

const OpenApiDocument = Schema.Struct({
  paths: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Unknown)
  ),
});

const methods = new Set(["get", "put", "post", "delete", "patch"]);

const Operation = Schema.Struct({ operationId: Schema.String });

const documentOf = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(OpenApiDocument))(
    read("peal-contract/out/openapi.json")
  );

/** The ids of the public API's operations (`posts.create`). */
export const operationIds = (): ReadonlySet<string> =>
  new Set(
    Object.values(documentOf().paths).flatMap((item) =>
      Object.entries(item)
        .filter(([method]) => methods.has(method))
        .map(
          ([, operation]) =>
            Schema.decodeUnknownSync(Operation)(operation).operationId
        )
    )
  );

/** The public API's operations, as `METHOD /api/v1/…` with `{name}` placeholders. */
export const operations = (): readonly {
  readonly method: string;
  readonly pattern: RegExp;
  readonly path: string;
}[] => {
  const document = documentOf();

  // The document itself, which the server serves beside the operations
  // (peal-server's `PublicApiLive`, `openapiPath`).
  const served = { "/api/v1/openapi.json": { get: {} } };

  return Object.entries({ ...document.paths, ...served }).flatMap(
    ([template, item]) =>
      Object.keys(item)
        .filter((method) => methods.has(method))
        .map((method) => ({
          method: method.toUpperCase(),
          path: template,
          pattern: new RegExp(
            `^${template.replaceAll(/\{[^}]+\}/gu, "[^/]+")}$`,
            "u"
          ),
        }))
  );
};

/** A curl command of a sample: its method and the API path it calls. */
export interface CurlCall {
  readonly method: string;
  readonly path: string;
  readonly text: string;
}

/** Every curl call to `/api/v1/` in a shell sample, continuation lines joined. */
export const curlCalls = (body: string): readonly CurlCall[] =>
  body
    .replaceAll("\\\n", " ")
    .split("\n")
    .filter((line) => /(?:^|\s|\$\()curl\s/u.test(line))
    .flatMap((line) => {
      const url = /\/api\/v1\/[^\s"'?#]*/u.exec(line)?.[0];

      if (url === undefined) {
        return [];
      }

      const explicit = /(?:-X|--request)\s+(?<method>[A-Z]+)/u.exec(line)
        ?.groups?.["method"];

      const sends =
        /\s(?:-d|--data(?:-raw|-binary)?|-F|--form|--json|-T|--upload-file)\s/u.test(
          line
        );

      return [
        {
          method: explicit ?? (sends ? "POST" : "GET"),
          path: url.replace(/\/$/u, ""),
          text: line.trim(),
        },
      ];
    });

/** The command line's commands, each with the flags its help lists. */
export const cliCommands = (): ReadonlyMap<string, ReadonlySet<string>> => {
  const help = read("peal-cli/out/help.txt");
  const commands = new Map<string, ReadonlySet<string>>();

  for (const section of help.split(/^\$ /mu).slice(1)) {
    const command = (section.split("\n")[0] ?? "")
      .replace(/\s+--help\s*$/u, "")
      .trim();

    const flags = new Set(
      [...section.matchAll(/^\s+(?<flag>--[\w-]+)/gmu)].map(
        (match) => match.groups?.["flag"] ?? ""
      )
    );

    flags.add("--help");
    commands.set(command, flags);
  }

  return commands;
};

/** A `peal` command line of a sample: the command it names and its flags. */
export interface CliCall {
  readonly command: string;
  readonly flags: readonly string[];
  readonly text: string;
}

/** Every `peal …` line of a shell sample, continuation lines joined. */
export const cliCalls = (body: string): readonly CliCall[] =>
  body
    .replaceAll("\\\n", " ")
    .split("\n")
    .map((line) => line.replace(/^\s*\$\s+/u, "").trim())
    .filter((line) => /^peal(?:\s|$)/u.test(line))
    .map((line) => {
      const words = line.split(/\s+/u);
      const command: string[] = [];

      for (const word of words) {
        if (!/^[a-z][\w-]*$/u.test(word)) {
          break;
        }

        command.push(word);
      }

      return {
        command: command.join(" "),
        flags: words
          .filter((word) => word.startsWith("--"))
          .map((word) => word.split("=")[0] ?? word),
        text: line,
      };
    });

const Tools = Schema.Array(Schema.Struct({ name: Schema.String }));

/** The MCP tools the server offers, by name. */
export const mcpTools = (): ReadonlySet<string> =>
  new Set(
    Schema.decodeUnknownSync(Schema.fromJsonString(Tools))(
      read("peal-mcp/out/tools.json")
    ).map(({ name }) => name)
  );

/** The tool a `MCP (<tool>)` tab names, if the block is one. */
export const mcpToolOf = (block: Block): string | undefined =>
  /^MCP \((?<tool>[^)]+)\)/u.exec(block.info)?.groups?.["tool"];

import * as Domain from "@alchemy.run/domain";
import * as DomainAi from "@alchemy.run/domain/Ai";
import { toCli } from "@alchemy.run/domain/Cli";
import * as DomainHttp from "@alchemy.run/domain/Http";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as Tool from "effect/ai/Tool";
import * as CliOutput from "effect/cli/CliOutput";
import * as Command from "effect/cli/Command";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as OpenApi from "effect/http-api/OpenApi";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { WorkspaceApi } from "../src/WorkspaceApi.api.ts";
import { expose } from "./Expose.ts";
import { PublicApi } from "./PublicApi.ts";

/**
 * Writes what the surfaces generated from WorkspaceApi look like, from the
 * one `expose` list, and the contract-style public API's OpenAPI document:
 * out/openapi.json, out/cli-help.txt, out/mcp-tools.json and
 * out/public-openapi.json.
 */
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory("out", { recursive: true });

  // Plain HTTP and OpenAPI.
  const http = DomainHttp.toHttpApi(WorkspaceApi, { expose });
  yield* fs.writeFileString("out/openapi.json", json(OpenApi.fromApi(http.api)));
  yield* fs.writeFileString("out/public-openapi.json", json(OpenApi.fromApi(PublicApi)));

  // The CLI's help: the root, then each subcommand and each read's own.
  const cli = toCli(WorkspaceApi, { name: "peal-links", expose });
  const helps: Array<string> = [];
  const formatter = CliOutput.defaultFormatter({ colors: false });
  const capture = CliOutput.layerPresenter({
    present: (event) =>
      Effect.sync(() => {
        if (event._tag === "Help") helps.push(`$ ${event.commandPath.join(" ")} --help\n${formatter.formatHelpDoc(event.helpDoc)}`);
      }),
  });
  const run = Command.runWith(cli, { version: "0.0.0" });
  const invocations = [
    [],
    ["choose-short-link-default"],
    ["short-link-report"],
    ["short-link-default"],
    ["short-link-default", "get"],
    ["short-link-clicks"],
    ["short-link-clicks", "get"],
    ["short-link-clicks", "list"],
  ];
  for (const path of invocations) {
    yield* run([...path, "--help"]).pipe(Effect.provide(capture), Effect.ignore);
  }
  yield* fs.writeFileString("out/cli-help.txt", `${helps.join("\n\n")}\n`);

  // The MCP tools: what tools/list shows of each.
  const { toolkit } = DomainAi.toToolkit(WorkspaceApi, { expose });
  const tools = Object.values(toolkit.tools).map((tool) => ({
    name: tool.name,
    description: Tool.getDescription(tool),
    annotations: {
      readOnlyHint: Context.get(tool.annotations, Tool.Readonly),
      destructiveHint: Context.get(tool.annotations, Tool.Destructive),
      idempotentHint: Context.get(tool.annotations, Tool.Idempotent),
      openWorldHint: Context.get(tool.annotations, Tool.OpenWorld),
    },
    inputSchema: Tool.getJsonSchema(tool),
    outputSchema: Tool.getJsonSchemaFromSchema(tool.successSchema),
  }));
  yield* fs.writeFileString("out/mcp-tools.json", json(tools));
  yield* Effect.log(`Wrote ${tools.length} tools, ${helps.length} help pages and two OpenAPI documents to out/`);
});

program.pipe(
  Effect.provide(
    Layer.mergeAll(
      BunServices.layer,
      // The CLI's calls need a protocol to type-check; --help never calls it.
      Domain.protocolHttp("http://localhost:0").pipe(Layer.provide(FetchHttpClient.layer)),
    ),
  ),
  BunRuntime.runMain,
);

/**
 * A made-up owner, their workspace and an API key, on a served server, for
 * trying the command line or MCP against a deployed stack:
 * `bun scripts/key.ts <url> <file>` writes `PEAL_URL`, `PEAL_WORKSPACE` and
 * `PEAL_API_KEY` to `<file>` (mode 600), never to the terminal. The key
 * holds what the short links and the audit logs read and change.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { issueKey, openWorkspace } from "./accounts.ts";
import { ScriptFailed } from "./ScriptFailed.ts";

declare const process: { readonly argv: ReadonlyArray<string> };

const url = process.argv[2];
const file = process.argv[3];

Effect.gen(function* () {
  if (url === undefined || file === undefined) {
    return yield* ScriptFailed.make({ message: "usage: bun scripts/key.ts <url> <file>" });
  }
  const run = `key-${yield* Clock.currentTimeMillis}`;
  const workspaceId = `ws-${run}`;
  const owner = yield* openWorkspace(url, `owner-${run}`, workspaceId);
  const key = yield* issueKey(url, owner, "Scripts", [
    "post:read",
    "organization:update",
    "analytics:read",
    "audit-logs:read",
  ]);
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(
    file,
    `PEAL_URL=${url}\nPEAL_WORKSPACE=${workspaceId}\nPEAL_API_KEY=${key}\n`,
    { mode: 0o600 },
  );
  yield* Console.log(`wrote PEAL_URL, PEAL_WORKSPACE (${workspaceId}) and PEAL_API_KEY to ${file}`);
}).pipe(Effect.provide([NodeServices.layer, FetchHttpClient.layer]), NodeRuntime.runMain);

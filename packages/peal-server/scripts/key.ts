/**
 * A made-up owner, their workspace and an API key, on a served server, for
 * trying the command line or MCP against a deployed stack:
 * `bun scripts/key.ts <url> <file>` writes `PEAL_URL`, `PEAL_WORKSPACE` and
 * `PEAL_API_KEY` to `<file>` (mode 600), never to the terminal. The key
 * holds what the short links and the audit logs read and change.
 */
import { writeFileSync } from "node:fs";
import { issueKey, openWorkspace } from "./accounts.ts";

declare const process: { readonly argv: ReadonlyArray<string>; exit(code: number): never };

const url = process.argv[2];
const file = process.argv[3];
if (url === undefined || file === undefined) {
  console.log("usage: bun scripts/key.ts <url> <file>");
  process.exit(1);
}
const run = `key-${Date.now()}`;
const workspaceId = `ws-${run}`;
const owner = await openWorkspace(url, `owner-${run}`, workspaceId);
const key = await issueKey(url, owner, "Scripts", ["post:read", "organization:update", "analytics:read", "audit-logs:read"]);
writeFileSync(file, `PEAL_URL=${url}\nPEAL_WORKSPACE=${workspaceId}\nPEAL_API_KEY=${key}\n`, { mode: 0o600 });
console.log(`wrote PEAL_URL, PEAL_WORKSPACE (${workspaceId}) and PEAL_API_KEY to ${file}`);

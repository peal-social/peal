# peal-mcp

The MCP tools over the domain models' member Apis, which the server serves
at `/mcp`. How a client signs in is in
[`packages/peal-domain/README.md`](../peal-domain/README.md) ("MCP").

- An agent is an application acting for a workspace. What it gets of a
  model is a list in `src/PealMcp.ts` (`<model>Tools`), typed against the
  model's Api; its comment says what is left out and why.
- Left to people, never a tool: deleting, approving, confirming, spend
  caps and spending, disconnecting, consent to applications, an endpoint's
  secrets and changes, uploads, a person's own notifications and legal
  connections, and the agent's sessions. No staff or internal Api.
- `out/tools.json` is generated (`bun nx run peal-mcp:generate`) and its
  test fails while it is stale; `test/PealMcp.test.ts` holds the list of
  tools, so a list's change updates both.
- The tests that call the tools through the whole server are the server's
  (`packages/peal-server/test/Mcp.test.ts`).

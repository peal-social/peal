import type * as DomainAi from "@alchemy.run/domain/Ai";
import type * as DomainCli from "@alchemy.run/domain/Cli";
import type * as DomainHttp from "@alchemy.run/domain/Http";
import type { WorkspaceApi } from "../src/WorkspaceApi.api.ts";

/**
 * The WorkspaceApi calls published over plain HTTP, the CLI and MCP: one
 * list for the three. It is every call that returns once. `watch` and
 * `events` (the live reads) are left out: `toHttpApi` would take them (as
 * Server-Sent Events), but `toCli` and `toToolkit` refuse them at the type
 * level, so a shared list cannot hold them.
 */
export const expose = [
  "ChooseShortLinkDefault",
  "ShortLinkReport",
  "ShortLinkDefault.get",
  "ShortLinkDefault.snapshot",
  "ShortLinkDefault.list",
  "ShortLinkClicks.get",
  "ShortLinkClicks.snapshot",
  "ShortLinkClicks.list",
] as const satisfies ReadonlyArray<
  DomainCli.Exposable<typeof WorkspaceApi> &
    DomainAi.Exposable<typeof WorkspaceApi> &
    DomainHttp.Exposable<typeof WorkspaceApi>
>;

import * as DomainAi from "@alchemy.run/domain/Ai";
import { ActivityApi } from "peal-activity/ActivityApi.api";
import { ShortLinksApi } from "peal-shortlinks/ShortLinksApi.api";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as Tool from "effect/ai/Tool";
import * as Context from "effect/Context";
import * as McpServer from "effect/ai/McpServer";
import * as Layer from "effect/Layer";

/**
 * What an agent gets of the short links: the workspace's default, which it
 * may change, one link's clicks by day, and the report across links. Left
 * out: the views' `list` and `snapshot`, which answer the model's own
 * emitted events and cursors, not anything an agent acts on; the staff and
 * internal Apis, which no agent of a workspace reaches.
 */
export const shortLinksTools = [
  "ChooseShortLinkDefault",
  "ShortLinkReport",
  "ShortLinkDefault.get",
  "ShortLinkClicks.get",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof ShortLinksApi>>;

/** What an agent gets of the activity log: the list, as `list_activity` gives it today. */
export const activityTools = ["ActivityList"] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof ActivityApi>>;

/**
 * Each domain's tools, registered on the `McpServer` in scope. Each call
 * carries the MCP request's headers to the model's Session, so an agent
 * signs in as any other client does. They are two Layers, not one: the host
 * gives each its own model (see `hostPeal` in peal-server).
 */
export const ShortLinksTools = DomainAi.toMcp(ShortLinksApi, { expose: shortLinksTools });
export const ActivityTools = DomainAi.toMcp(ActivityApi, { expose: activityTools });

/** What `tools/list` shows of every tool: name, description, hints and schemas. */
export const listing = () =>
  [
    DomainAi.toToolkit(ShortLinksApi, { expose: shortLinksTools }).toolkit,
    DomainAi.toToolkit(ActivityApi, { expose: activityTools }).toolkit,
  ].flatMap((toolkit) =>
    Object.values(toolkit.tools).map((tool) => ({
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
    })),
  );

/** One MCP server named `peal`, Streamable HTTP at `path` on the server's router. */
export const transport = (path: `/${string}` = "/mcp") =>
  McpServer.layerHttp({ name: "peal", version: "0.0.0", path, protocols: [McpProtocol.v2025_11_25] });

/** Both domains' tools on one MCP server, each over the Layer that hosts its model. */
export const layerHttp = <S, ES, RS, A, EA, RA>(
  hosts: {
    readonly shortLinks: Layer.Layer<S, ES, RS>;
    readonly activity: Layer.Layer<A, EA, RA>;
  },
  path: `/${string}` = "/mcp",
) =>
  Layer.mergeAll(
    ShortLinksTools.pipe(Layer.provide(hosts.shortLinks)),
    ActivityTools.pipe(Layer.provide(hosts.activity)),
  ).pipe(Layer.provide(transport(path)));

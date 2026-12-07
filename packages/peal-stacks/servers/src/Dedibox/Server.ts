import * as Dedibox from "@distilled.cloud/scaleway/dedibox_v1";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import type { Architecture } from "../Stack.ts";
import type { Providers } from "./Providers.ts";
import { ServerNotCreated } from "./ServerNotCreated.ts";

export type { Architecture };

/** What the stacks read of a dedicated server. */
export interface ServerAttributes {
  /** The hosting company's id of the server. */
  readonly serverId: number;
  readonly hostname: string;
  readonly zone: string;
  /** The server's public IPv4 address: kept `Redacted`, as no server's address is in Git or in logs. */
  readonly ipv4: Redacted.Redacted<string>;
  /** The id of that address, which its reverse DNS is set on. */
  readonly ipv4Id: number;
  /** The architecture of the installed system, which Postgres's backups are bound to. */
  readonly architecture: Architecture;
  readonly datacenter: string | undefined;
  /** The server's tags at the hosting company, as observed. */
  readonly tags: ReadonlyArray<string>;
  /** The project the server belongs to, where the administrators' keys are registered. */
  readonly projectId: string;
  /**
   * Whether the server has a BMC, whose console (`startBMCAccess`, for one
   * address, for a while) is a way in when SSH is not. Without one, the
   * way in is the rescue system (`startRescue`: a reboot into a system
   * reached by SSH with a password of the hosting company's).
   */
  readonly bmc: boolean;
}

/**
 * A dedicated server at the hosting company (its Dedibox offer). Peal's
 * servers are made by hand: this resource is only ever looked up
 * (`Server.lookup({ hostname, zone, projectId })`), which reads, binds like a declared
 * resource and writes no state. Declaring one is refused: creating a
 * server is a paid order, and installing one wipes its disks.
 *
 * @resource
 */
interface Server extends Resource<
  "Peal.Dedibox.Server",
  {
    /**
     * How a server is found: its host name at the hosting company, in its zone
     * and project. The API refuses to list servers without a project
     * (`project_id: This value should not be blank`, the first live run,
     * 2026-12-01).
     */
    readonly hostname: string;
    readonly zone: string;
    readonly projectId: string;
  },
  ServerAttributes,
  never,
  Providers,
  {
    readonly hostname: string;
    readonly zone: string;
    readonly projectId: string;
  }
> {}

export const Server = Resource<Server>("Peal.Dedibox.Server");

type ServerLookup = Server["Lookup"];

const architectureOf = (arch: string | undefined): Architecture =>
  arch === "amd64" || arch === "arm64" || arch === "x86" || arch === "arm" ? arch : "unknown";

/** The server's own public IPv4 address, among its interfaces' addresses. */
const publicIpv4Of = (server: Dedibox.Server) =>
  (server.interfaces ?? [])
    .filter((card) => card.type === "normal")
    .flatMap((card) => card.ips ?? [])
    .find((ip) => ip.version === "ipv4");

/** A server's attributes, from the hosting company's answer. */
export const attributesOf = (
  server: Dedibox.Server,
  zone: string,
): ServerAttributes | undefined => {
  const ip = publicIpv4Of(server);
  if (server.id === undefined || ip?.address === undefined || ip.ip_id === undefined)
    return undefined;
  return {
    serverId: server.id,
    hostname: server.hostname ?? "",
    zone,
    ipv4: Redacted.make(ip.address),
    ipv4Id: ip.ip_id,
    architecture: architectureOf(server.os?.arch),
    datacenter: server.location?.datacenter_name,
    tags: server.tags ?? [],
    projectId: server.project_id ?? "",
    bmc: server.has_bmc === true,
  };
};

/**
 * Finds the one server with this exact host name. The search the API offers
 * matches parts of names, so the exact name is checked here; two servers of
 * the same name are refused rather than one picked.
 */
const findServer = Effect.fn(function* ({ hostname, zone, projectId }: ServerLookup) {
  const summaries = yield* Dedibox.listServers
    .items({ zone, project_id: projectId, search: hostname })
    .pipe(Stream.runCollect);
  const matches = Array.from(summaries).filter((summary) => summary.hostname === hostname);
  if (matches.length > 1) {
    return yield* Effect.die(new Error(`More than one server is named ${hostname} in ${zone}.`));
  }
  const id = matches[0]?.id;
  if (id === undefined) return undefined;
  return attributesOf(yield* Dedibox.getServer({ zone, server_id: id }), zone);
});

export const ServerProvider = () =>
  Provider.succeed(
    Server,
    Server.Provider.of({
      lookup: findServer,
      list: () => Effect.succeed([]),
      read: () => Effect.undefined,
      reconcile: ({ news }) => Effect.fail(new ServerNotCreated({ hostname: news.hostname })),
      // Never created, so never deleted: a server leaves the stack and stays.
      delete: () => Effect.void,
    }),
  );

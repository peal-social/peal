import type * as Domain from "@alchemy.run/domain";
import { Layer } from "effect";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";

// The domain models the web app calls, each through its own Api's typed
// client (`Api.layerClient`): the server serves each Api's Domain protocol
// at `/rpc/<name>` (peal-server's `rpcPaths`), and the browser reaches it
// through the app's own origin at `/api/rpc/<name>`, which src/proxy.ts
// forwards there. A model joins this list when its screens are ported.

export { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";

export { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";

export { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";

/** The Apis the web app calls, by the name their Domain protocol is served under. */
export const domainApis = {
  access: AccessApi,
  "audit-logs": AuditLogsApi,
  "short-links": ShortLinksApi,
} as const;

export type DomainApiName = keyof typeof domainApis;

/** Every client the app's atoms and pages ask for. */
export type DomainClients =
  | Domain.Api.ClientKey<"access">
  | Domain.Api.ClientKey<"audit-logs">
  | Domain.Api.ClientKey<"short-links">;

/** A client's protocol, as `Domain.protocolHttp` and its kin provide it. */
type Protocol = Layer.Success<ReturnType<typeof Domain.protocolHttp>>;

/** Where the browser reaches an Api: on the app's own origin, under `/api`. */
export const browserRpcPath = (name: DomainApiName): string =>
  `/api/rpc/${name}`;

/** Where the server serves an Api's Domain protocol. */
export const serverRpcPath = (name: DomainApiName): string => `/rpc/${name}`;

/**
 * Every client, each over the protocol `protocolAt` gives for its address:
 * the WebSocket protocol in the browser, the HTTP one on the server.
 */
export const clientsAt = <R>(
  protocolAt: (name: DomainApiName) => Layer.Layer<Protocol, never, R>
): Layer.Layer<DomainClients, never, R> =>
  Layer.mergeAll(
    AccessApi.layerClient.pipe(Layer.provide(protocolAt("access"))),
    AuditLogsApi.layerClient.pipe(Layer.provide(protocolAt("audit-logs"))),
    ShortLinksApi.layerClient.pipe(Layer.provide(protocolAt("short-links")))
  );

/**
 * The options that name the workspace a call acts in: the `peal-workspace`
 * header the server's session reads (never the path, never the client as a
 * whole, so two workspaces' calls stay apart).
 */
export const inWorkspace = (workspaceId: string) => ({
  headers: { [workspaceHeader]: workspaceId },
});

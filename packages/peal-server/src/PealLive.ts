import * as Domain from "@alchemy.run/domain";
import { Access, AccessHandlers } from "peal-domain-access/Access.model";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { type EntryIndex, MemoryEntryIndex } from "peal-domain-audit-logs/EntryIndex";
import { AuditLogs, AuditLogsHandlers } from "peal-domain-audit-logs/AuditLogs.model";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { InternalApi as AuditLogsInternalApi } from "peal-domain-audit-logs/InternalApi.api";
import { type LinkIndex, MemoryLinkIndex } from "peal-domain-short-links/Clicks/LinkIndex";
import { ShortLinks, ShortLinksHandlers } from "peal-domain-short-links/ShortLinks.model";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { InternalApi as ShortLinksInternalApi } from "peal-domain-short-links/InternalApi.api";
import { StaffApi as ShortLinksStaffApi } from "peal-domain-short-links/StaffApi.api";
import * as Layer from "effect/Layer";
import { AuditedLive } from "./AuditLogs/AuditedLive.ts";
import { type Auth, AuthLive, inMemorySecret } from "./Auth/Auth.ts";
import { Memory } from "@alchemy.run/better-auth/Memory";
import { AuthenticatorLive } from "./Auth/Authenticator.ts";
import { SessionLive } from "./Auth/SessionLive.ts";

const shortLinksModel = ShortLinks.layer(ShortLinksHandlers);
const auditLogsModel = AuditLogs.layer(AuditLogsHandlers);
const accessModel = Access.layer(AccessHandlers);

/**
 * Every Api the session judges: their views and queries are reads, anything
 * else a change. A new model's Apis join it.
 */
export const servedApis = [ShortLinksApi, ShortLinksStaffApi, AuditLogsApi, AccessApi] as const;

/**
 * Every model on one platform, kept apart. A model's Layer provides
 * `Model.Internals`, one service for whichever model is in scope: two
 * models merged into one context would leave every Api reading the last
 * one's. So each model is its own Layer, over the one platform and the
 * stores they share, and whatever serves an Api (its in-process client, its
 * Domain protocol, its staff routes, its MCP tools) is given only its own
 * model. Every model's member-facing Apis get the `Session` middleware,
 * over Better Auth and the access model's own internal client, and the
 * `Audited` middleware, which records through the audit logs' own internal
 * client. `clients` are the long-lived in-process clients the server's own
 * code calls.
 *
 * `auth` is Better Auth over where it keeps accounts and sessions:
 * `AuthLive(PostgresAuthDatabase(url))` on the cluster, memory otherwise.
 */
export const hostPeal = <P, EP, RP, ES, RS, EA>(
  platform: Layer.Layer<P, EP, RP>,
  stores: Layer.Layer<LinkIndex | EntryIndex, ES, RS>,
  auth: Layer.Layer<Auth, EA>,
) => {
  // One Layer value for every model: built once, so they share one platform.
  const shared = Layer.mergeAll(platform, stores);
  // The access model alone, for the session's own reads of it.
  const accessHost = accessModel.pipe(Layer.provide(shared));
  const authenticator = AuthenticatorLive.pipe(
    Layer.provide(AccessInternalApi.layerClientInProcess.pipe(Layer.provide(accessHost))),
    Layer.provideMerge(auth),
  );
  const session = SessionLive(servedApis).pipe(Layer.provideMerge(authenticator));
  const auditLogs = session.pipe(Layer.provideMerge(auditLogsModel), Layer.provide(shared));
  const recording = AuditedLive.pipe(
    Layer.provide(AuditLogsInternalApi.layerClientInProcess.pipe(Layer.provide(auditLogs))),
  );
  const shortLinks = Layer.mergeAll(session, recording).pipe(Layer.provideMerge(shortLinksModel), Layer.provide(shared));
  const access = Layer.mergeAll(session, recording).pipe(Layer.provideMerge(accessHost));
  const clients = Layer.mergeAll(
    Layer.mergeAll(ShortLinksInternalApi.layerClientInProcess, ShortLinksApi.layerClientInProcess).pipe(
      Layer.provide(shortLinks),
    ),
    Layer.mergeAll(AuditLogsInternalApi.layerClientInProcess, AuditLogsApi.layerClientInProcess).pipe(
      Layer.provide(auditLogs),
    ),
    Layer.mergeAll(AccessInternalApi.layerClientInProcess, AccessApi.layerClientInProcess).pipe(Layer.provide(access)),
    session,
  );
  return { shortLinks, auditLogs, access, clients };
};

/** Both indexes in memory. */
export const MemoryStores = Layer.mergeAll(MemoryLinkIndex, MemoryEntryIndex);

/**
 * Everything in memory: what the tests and `bun run dev` run. A fresh set of
 * models, and a fresh Better Auth store, each time it is called.
 */
export const pealInMemory = () =>
  hostPeal(Domain.InMemory, MemoryStores, AuthLive(Memory(), { secret: inMemorySecret }));

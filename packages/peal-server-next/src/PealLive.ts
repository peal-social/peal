import * as Domain from "@alchemy.run/domain";
import { type EntryIndex, MemoryEntryIndex } from "peal-domain-audit-logs/EntryIndex";
import { AuditLogs, AuditLogsHandlers } from "peal-domain-audit-logs/AuditLogs.model";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { InternalApi as AuditLogsInternalApi } from "peal-domain-audit-logs/InternalApi.api";
import { type LinkIndex, MemoryLinkIndex } from "peal-domain-short-links/Clicks/LinkIndex";
import { ShortLinks, ShortLinksHandlers } from "peal-domain-short-links/ShortLinks.model";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { InternalApi as ShortLinksInternalApi } from "peal-domain-short-links/InternalApi.api";
import * as Layer from "effect/Layer";
import { AuditedLive } from "./AuditLogs/AuditedLive.ts";
import { SessionLive } from "./Session.ts";

const shortLinksModel = ShortLinks.layer(ShortLinksHandlers);
const auditLogsModel = AuditLogs.layer(AuditLogsHandlers);

/**
 * Both models on one platform, kept apart. A model's Layer provides
 * `Model.Internals`, one service for whichever model is in scope: two
 * models merged into one context would leave every Api reading the last
 * one's. So each model is its own Layer, over the one platform and the
 * stores they share, and whatever serves an Api (its in-process client, its
 * Domain protocol, its staff routes, its MCP tools) is given only its own
 * model. Every model's member-facing Apis get the `Audited` middleware,
 * which records through the audit logs' own internal client. `clients` are
 * the long-lived in-process clients the server's own code calls.
 */
export const hostPeal = <P, EP, RP, ES, RS>(
  platform: Layer.Layer<P, EP, RP>,
  stores: Layer.Layer<LinkIndex | EntryIndex, ES, RS>,
) => {
  // One Layer value for both models: built once, so they share one platform.
  const shared = Layer.mergeAll(platform, stores);
  const auditLogs = SessionLive.pipe(Layer.provideMerge(auditLogsModel), Layer.provide(shared));
  const recording = AuditedLive.pipe(
    Layer.provide(AuditLogsInternalApi.layerClientInProcess.pipe(Layer.provide(auditLogs))),
  );
  const shortLinks = Layer.mergeAll(SessionLive, recording).pipe(
    Layer.provideMerge(shortLinksModel),
    Layer.provide(shared),
  );
  const clients = Layer.mergeAll(
    Layer.mergeAll(ShortLinksInternalApi.layerClientInProcess, ShortLinksApi.layerClientInProcess).pipe(
      Layer.provide(shortLinks),
    ),
    Layer.mergeAll(AuditLogsInternalApi.layerClientInProcess, AuditLogsApi.layerClientInProcess).pipe(
      Layer.provide(auditLogs),
    ),
    SessionLive,
  );
  return { shortLinks, auditLogs, clients };
};

/** Both indexes in memory. */
export const MemoryStores = Layer.mergeAll(MemoryLinkIndex, MemoryEntryIndex);

/** Everything in memory: what the tests and `bun run dev` run. A fresh pair of models each time it is called. */
export const pealInMemory = () => hostPeal(Domain.InMemory, MemoryStores);

import * as Layer from "effect/Layer";
import { Inbox, InboxHandlers } from "peal-domain-inbox/Inbox.model";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { memoryInbox } from "peal-domain-inbox/Memory";
import { PlatformCallsLive } from "../Platforms/Calls.ts";
import { QuotaLedgerFromConfig } from "../Platforms/Google/DrizzleQuotaLedger.ts";
import { MemoryAccountDirectory } from "./AccountDirectory.ts";
import { InboxAllowanceLive, InboxMembersLive } from "./AllowanceLive.ts";
import { GateLive, InboxGateLive } from "./GateLive.ts";
import { InboxMeterLive } from "./InboxMeter.ts";
import { fillInboxReader, InboxReaderSlot } from "./InboxReader.ts";
import {
  AccountLookupLive,
  ConversationLookupLive,
  LookupLive,
  ReviewLookupLive,
  StandingsLive,
  ThreadLookupLive,
} from "./LookupLive.ts";
import { MemoryReviewLocations } from "./ReviewLocations.ts";

export { grants } from "peal-domain-inbox/Grants";
export { InboxApi, InboxInternalApi };

const inboxModel = Inbox.layer(InboxHandlers);

/**
 * The inbox's stores in memory, over shared rows, with the reviews sweep's
 * locations and the events route's directory: what the tests and the local
 * entry run. `DrizzleInboxStores` (with `AccountDirectoryOverIndex`) is the
 * Postgres one.
 */
export const MemoryInboxStores = Layer.suspend(() =>
  Layer.mergeAll(memoryInbox().stores, MemoryReviewLocations, MemoryAccountDirectory),
);

/**
 * The inbox, hosted: the model with every port it declares implemented,
 * its middlewares, and the reader its ports use, handed the model's own
 * client once it is up; and the `InboxGate` the sweeps read through. `member` is the `Session` and `Audited` pair every
 * member-facing model gets (`hostPeal`'s `member`).
 *
 * What it still needs from the server, provided by the wiring: the
 * platform and the inbox's stores (`MemoryInboxStores` or
 * `DrizzleInboxStores`), the billing, social accounts and access models'
 * internal clients, the social accounts' `Gate` and `TokenVault`, the
 * platform adapters that renew tokens (`PlatformAdapters`), the inbox's
 * adapters (`InboxPlatforms`) and its settings (`InboxSettings`).
 */
export const hostInbox = <M, EM, RM>(member: Layer.Layer<M, EM, RM>) => {
  const standings = StandingsLive;
  const middlewares = Layer.mergeAll(
    LookupLive,
    ThreadLookupLive,
    ReviewLookupLive,
    ConversationLookupLive,
    AccountLookupLive,
  ).pipe(Layer.provide(standings));
  // The social accounts' gate as the inbox calls platforms: its `Gate` port, and the sweeps' reads.
  const gateway = InboxGateLive.pipe(Layer.provide(PlatformCallsLive));
  const meter = InboxMeterLive;
  const ports = Layer.mergeAll(
    GateLive.pipe(Layer.provide(Layer.mergeAll(gateway, meter))),
    InboxAllowanceLive,
    InboxMembersLive,
  );
  const core = Layer.mergeAll(member, middlewares).pipe(
    Layer.provideMerge(inboxModel),
    Layer.provide(ports),
    Layer.provide(InboxReaderSlot),
  );
  // The ports read the model they serve: handed its client once it is up.
  const fill = fillInboxReader.pipe(
    Layer.provide(InboxInternalApi.layerClientInProcess.pipe(Layer.provide(core))),
    Layer.provide(InboxReaderSlot),
  );
  // What the sweeps claim on billing's meters for the reads and sends a platform bills (X's).
  // And the server's quota ledger, which marks the messages' subscriptions renewed for the day.
  return Layer.mergeAll(core, fill, gateway, meter, QuotaLedgerFromConfig);
};

/** The inbox's long-lived in-process clients, over its host: what the sweeps and the events route call. */
export const inboxClients = <A, E, R>(host: Layer.Layer<A, E, R>) =>
  Layer.mergeAll(InboxInternalApi.layerClientInProcess, InboxApi.layerClientInProcess).pipe(
    Layer.provide(host),
  );

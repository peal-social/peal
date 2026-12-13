import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Platform } from "peal-domain-inbox/Platform";
import type { InboxAdapter } from "../../Inbox/InboxPlatforms.ts";
import { facebookInbox } from "../Facebook/FacebookInbox.ts";
import { QuotaLedgerFromConfig } from "../Google/DrizzleQuotaLedger.ts";
import { QuotaLedger } from "../Google/Quota.ts";
import { instagramInbox } from "../Instagram/InstagramInbox.ts";
import { threadsInbox } from "../Threads/ThreadsInbox.ts";
import { ledgerPace } from "./MetaInbox.ts";
import { metaSettings } from "./MetaSettings.ts";

/** The inbox's adapters of Meta's platforms whose apps are set, for `RealInboxPlatforms`. */
export const metaInboxEntry = Effect.gen(function* () {
  const settings = yield* metaSettings;
  const entry: Partial<Record<Platform, InboxAdapter>> = {};
  // The Conversations API's pace kept on the server's ledger, so every runner keeps it alike.
  const ledger = yield* Effect.flatMap(Layer.build(QuotaLedgerFromConfig), (built) =>
    Effect.provide(Effect.service(QuotaLedger), built),
  ).pipe(Effect.orDie);
  const messaging = { humanAgent: settings.humanAgent, pacer: ledgerPace(ledger) };
  if (settings.meta !== null)
    entry.facebook = yield* facebookInbox({
      app: settings.meta,
      hosts: settings.hosts,
      messaging,
      comments: settings.comments.has("facebook"),
    });
  if (settings.meta !== null || settings.instagram !== null) {
    entry.instagram = yield* instagramInbox({
      metaApp: settings.meta,
      hosts: settings.hosts,
      messaging,
    });
  }
  if (settings.threads !== null) entry.threads = yield* threadsInbox({ hosts: settings.hosts });

  return entry;
});

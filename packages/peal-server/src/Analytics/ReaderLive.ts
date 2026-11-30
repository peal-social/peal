import { PutOff, Reader, Unreadable } from "peal-domain-analytics/Reader.external";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Gate } from "peal-domain-social-accounts/Gate";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Platform } from "peal-domain-analytics/Platform";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { TokenVault } from "../SocialAccounts/TokenVault.ts";
import { type MetricsAdapter, MetricsAdapters, type ReadCall } from "./MetricsAdapters.ts";

/**
 * The analytics model's `Reader`, through the social accounts' gate: one
 * platform call at a time per account, in turn with publishing, the inbox
 * and token renewals. Inside the gate it reads the account's `Access` and
 * judges before any platform is asked:
 *
 * - an account unknown, gone, or of another workspace than the post's is
 *   `disconnected` (its posts stop; the social accounts model announces
 *   the departure, which untracks the account itself);
 * - one waiting for its place, turned off, waiting for a reconnect, or
 *   with no token set is `paused`;
 * - a platform with no metrics reader is `unsupported`.
 *
 * A gate that did not take the call, or lost it, puts the read off: a read
 * changes nothing on the platform, so it is safe to make again at the next
 * slot. What the reader answers passes through, ids and counts only.
 */
export const ReaderLive = Reader.toLayer(
  Effect.gen(function* () {
    const gate = yield* Gate;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const adapters = yield* MetricsAdapters;
    const vault = yield* TokenVault;
    const context = yield* Effect.context<never>();

    const through = <A>(
      socialAccountId: SocialAccountId,
      workspaceId: WorkspaceId,
      platform: Platform,
      read: (adapter: MetricsAdapter, call: ReadCall) => Effect.Effect<A, PutOff | Unreadable>,
    ) =>
      gate
        .serial(
          socialAccountId,
          Effect.gen(function* () {
            const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(Effect.orDie);
            if (access === null || access._tag === "Unknown" || access._tag === "Gone" || access.workspaceId !== workspaceId) {
              return yield* new Unreadable({ reason: "disconnected" });
            }
            if (access._tag === "Pending" || access.disabled || access.reconnectNeeded) {
              return yield* new Unreadable({ reason: "paused" });
            }
            const adapter = adapters.of(platform);
            if (adapter === undefined) return yield* new Unreadable({ reason: "unsupported" });
            const set = yield* vault.current(socialAccountId);
            if (Option.isNone(set)) return yield* new Unreadable({ reason: "paused" });
            return yield* read(adapter, { socialAccountId, secret: set.value.secret, scopes: access.scopes });
          }),
        )
        .pipe(
          Effect.catchTag(["NotTaken", "Lost"], () => Effect.fail(new PutOff())),
          Effect.provide(context),
        );

    return {
      post: ({ socialAccountId, workspaceId, platform, platformPostId }) =>
        through(socialAccountId, workspaceId, platform, (adapter, call) => adapter.post({ ...call, platformPostId })),
      socialAccount: ({ socialAccountId, workspaceId, platform }) =>
        through(socialAccountId, workspaceId, platform, (adapter, call) => adapter.socialAccount(call)),
    };
  }),
);

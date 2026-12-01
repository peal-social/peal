import { PutOff, Reader, Unreadable } from "peal-domain-analytics/Reader.external";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Platform } from "peal-domain-analytics/Platform";
import * as Effect from "effect/Effect";
import { PlatformCalls } from "../Platforms/Calls.ts";
import { TokenRefused } from "../Platforms/Refusal/TokenRefused.ts";
import { type MetricsAdapter, MetricsAdapters, type ReadCall } from "./MetricsAdapters.ts";

/**
 * The analytics model's `Reader`, through the social accounts' gate
 * (`PlatformCalls.withToken`): one platform call at a time per account, in
 * turn with publishing, the inbox and token renewals, with the token in
 * force, renewed first if it ran out. It judges before any platform is
 * asked:
 *
 * - an account unknown, gone, or of another workspace than the post's is
 *   `disconnected` (its posts stop; the social accounts model announces
 *   the departure, which untracks the account itself);
 * - one waiting for its place, turned off, waiting for a reconnect, or
 *   with no token set is `paused`;
 * - a platform with no metrics reader is `unsupported`.
 *
 * Only a reader's `TokenRefused`, which it answers from the platform's
 * own JSON error naming the token, renews the token and, refused again,
 * marks the account; a lack of scope, a 401 without that error, an outage
 * never do. A gate that did not take the call, lost it, or a renewal the
 * platform did not answer puts the read off: a read changes nothing on the
 * platform, so it is safe to make again at the next slot. What the reader
 * answers passes through, ids and counts only.
 */
export const ReaderLive = Reader.toLayer(
  Effect.gen(function* () {
    const calls = yield* PlatformCalls;
    const adapters = yield* MetricsAdapters;
    const context = yield* Effect.context<never>();

    const through = <A>(
      socialAccountId: SocialAccountId,
      workspaceId: WorkspaceId,
      platform: Platform,
      read: (adapter: MetricsAdapter, call: ReadCall) => Effect.Effect<A, PutOff | Unreadable | TokenRefused>,
    ) =>
      calls
        .withToken(
          socialAccountId,
          (grant, access) => {
            if (access.workspaceId !== workspaceId) return Effect.fail(new Unreadable({ reason: "disconnected" }));
            const adapter = adapters.of(platform);
            if (adapter === undefined) return Effect.fail(new Unreadable({ reason: "unsupported" }));
            return read(adapter, { socialAccountId, secret: grant.secret, scopes: access.scopes });
          },
          (error) => error instanceof TokenRefused,
        )
        .pipe(
          Effect.catchTag("Unusable", ({ reason }) =>
            Effect.fail(new Unreadable({ reason: reason === "disconnected" ? "disconnected" : "paused" })),
          ),
          // Never seen by the caller (the gate renews or marks), but typed: the account waits for a reconnect.
          Effect.catchTag("TokenRefused", () => Effect.fail(new Unreadable({ reason: "paused" }))),
          Effect.catchTag(["NotTaken", "Lost", "Unavailable"], () => Effect.fail(new PutOff())),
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

import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import type { CurrentActor } from "./CurrentActor.context.ts";

/** Longest lifetime of a `/review/:token` or `/connect/:token` link. */
export const maxShareLinkDays = 30;

export class ShareLinkExpiryOutOfRange extends Domain.Rejection(
  "ShareLinkExpiryOutOfRange",
  { reason: Schema.String },
  { httpApiStatus: 400 },
) {}

/** Digest of the link token the server made for the command being handled. */
export class IssuedShareLink extends Domain.RequestContext<IssuedShareLink>()(
  "Peal/IssuedShareLink",
  Schema.Struct({ digest: Schema.NonEmptyString.check(Schema.isMaxLength(256)) }),
) {}

/**
 * Makes the secret token of a share link on the server, hands its digest to the command, and
 * adds the link to the reply. Callers never choose the token.
 */
export class ShareLinkIssuer extends RpcMiddleware.Service<
  ShareLinkIssuer,
  { provides: IssuedShareLink; requires: CurrentActor }
>()("Peal/ShareLinkIssuer") {}

/** Requires a link expiry in the future and at most `maxShareLinkDays` away. */
export const requireShareLinkExpiry = (
  expiresAt: DateTime.Utc,
): Effect.Effect<void, ShareLinkExpiryOutOfRange> =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;

    if (
      DateTime.isLessThanOrEqualTo(expiresAt, now) ||
      DateTime.isGreaterThan(expiresAt, DateTime.add(now, { days: maxShareLinkDays }))
    ) {
      return yield* new ShareLinkExpiryOutOfRange({
        reason: `The link must expire in the future, at most ${String(maxShareLinkDays)} days from now.`,
      });
    }
  });

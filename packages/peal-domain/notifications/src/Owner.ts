import * as Effect from "effect/Effect";
import { signedIn } from "peal-domain-shared/Permission";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import type { UserId } from "peal-domain-shared/User.id";
import { NotYours } from "./NotYours.rejection.ts";

/**
 * The caller, when they are the person `userId` names: their notices and
 * choices belong to them, not to a workspace, so no role reaches them. An
 * API key or a partner key acts for a workspace, never for a person, and
 * is refused; staff acting as the person read, and change nothing.
 */
export const owner = Effect.fn(function* (userId: UserId, change: boolean) {
  const caller = yield* signedIn();
  const via = caller.via;
  if (via?._tag === "ApiKey" || via?._tag === "PartnerKey") return yield* PersonRequired.make();
  if (change && via?._tag === "Session" && via.impersonatedBy !== undefined)
    return yield* PersonRequired.make();
  if (caller.userId !== userId) return yield* NotYours.make();

  return caller;
});

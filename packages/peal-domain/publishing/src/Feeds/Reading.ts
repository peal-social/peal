import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { MemberActor } from "peal-domain-shared/Actor";
import type { Starter } from "../Post/Behalf.ts";
import { addressProblem } from "./Address.ts";
import { FeedAddressRefused } from "./FeedAddressRefused.rejection.ts";
import {
  FeedReadsLimited,
  type FollowsState,
  readsIn,
  readsPerHour,
  untilNextHour,
} from "./Follows.aggregate.ts";

/** The address, if Peal reads it; else why not. */
export const checkAddress = Effect.fn(function* (address: string) {
  const problem = addressProblem(address);
  if (problem !== undefined) return yield* FeedAddressRefused.make({ reason: problem });
});

/** One more read of an address a member gave fits the workspace's hour. */
export const checkReads = Effect.fn(function* (follows: FollowsState, now: DateTime.Utc) {
  if (readsIn(follows, now) >= readsPerHour)
    return yield* FeedReadsLimited.make({ retryAfterSeconds: untilNextHour(now) });
});

/** The member as a feed's posts act as them: who they are, and how they came. */
export const starterOf = (actor: MemberActor): Starter =>
  actor.via === undefined ? { userId: actor.userId } : { userId: actor.userId, via: actor.via };

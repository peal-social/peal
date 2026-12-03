import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { PostFinished } from "../Post/PostFinished.event.ts";
import { TargetSettled } from "../Post/TargetSettled.event.ts";

/** The key a call is made under, the same for every run of it: what the platform's idempotency rests on. */
export const idempotencyKeyOf = (
  targetId: string,
  round: number,
  part: number,
  attempt: number,
): string => `${targetId}/${round}/${part}/${attempt}`;

/**
 * A call to the platform is about to be made, and nothing else of the
 * target starts until it ends: recorded and committed before the call
 * leaves, so a run that finds it without an end knows the post may have
 * gone out, and never sends it again.
 */
export class CallStarted extends Domain.Event("CallStarted", {
  targetId: PostTargetId,
  round: Schema.Int,
  part: Schema.Int,
  attempt: Schema.Int,
  idempotencyKey: Schema.String,
}) {}

/** Make the call, when it was started now and when, under which key. */
const Go = Schema.TaggedStruct("Go", {
  startedAt: Schema.DateTimeUtc,
  idempotencyKey: Schema.String,
});

/** Make nothing: the target is no longer sending in this round, or a cancel was asked. */
const Stop = Schema.TaggedStruct("Stop", {});

/**
 * Ask to make one call: one attempt at one part of a target in one round.
 * Sent by the `Send` saga just before it calls the platform. Never refused:
 * a target cancelled meanwhile settles cancelled instead, and one sent
 * again in a later round, or a post deleted, answers `Stop`.
 */
export class StartCall extends Domain.Command(
  "StartCall",
  {
    input: {
      postId: PostId,
      targetId: PostTargetId,
      round: Schema.Int,
      part: Schema.Int,
      attempt: Schema.Int,
    },
    events: [CallStarted, TargetSettled, PostFinished],
    reply: { call: Schema.Union([Go, Stop]) },
  },
  {
    description:
      "Records that a call to the platform is about to be made, or answers that none must be.",
  },
) {}

import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import { FollowUpRuleId } from "peal-domain-publishing/FollowUps/FollowUpRule.id";
import type { RuleState } from "peal-domain-publishing/FollowUps/RuleState";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import type { QueueState } from "peal-domain-publishing/Queue/Queue.aggregate";
import type { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import type { PostId } from "peal-domain-shared/Post.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";

type Internal = typeof PublishingInternalApi.Client.Service;

/** One call of a target, as `DispatchCall` names it. */
export interface CallKey {
  readonly postId: PostId;
  readonly targetId: PostTargetId;
  readonly round: number;
  readonly part: number;
  readonly attempt: number;
}
type Member = typeof PublishingApi.Client.Service;

/**
 * What the server's ports read of the publishing model while they serve
 * it: a post's `Outgoing` view (what the gate sends), a follow-up rule's
 * `RuleOutgoing` (its comment), and a queue's `Timetable` (its next free
 * time), read with the caller's own headers. The ports are part of what
 * hosts that model, so its clients cannot be built before them: the
 * reader waits for the clients, which {@link fillOutgoing} hands it once
 * the model is up, in the same build.
 */
export class OutgoingReader extends Context.Service<
  OutgoingReader,
  {
    readonly read: (postId: PostId) => Effect.Effect<PostState>;
    /** Reads the post's live aggregate state directly, with no view lag (`PostSnapshot`). */
    readonly current: (postId: PostId) => Effect.Effect<PostState>;
    readonly rule: (ruleId: string) => Effect.Effect<RuleState>;
    readonly timetable: (queueId: QueueId, headers: Headers.Headers) => Effect.Effect<QueueState>;
    /**
     * Records that a started call's request leaves now (`DispatchCall`), under
     * a command id made from the call: `true` when it may leave.
     */
    readonly dispatch: (call: CallKey) => Effect.Effect<boolean>;
    readonly fill: (internal: Internal, member: Member) => Effect.Effect<void>;
  }
>()("Peal/Publishing/OutgoingReader") {}

/** An empty reader: one per build, as Layers are shared by reference. */
export const OutgoingReaderSlot = Layer.effect(
  OutgoingReader,
  Effect.map(Deferred.make<{ readonly internal: Internal; readonly member: Member }>(), (clients) =>
    OutgoingReader.of({
      read: (postId) =>
        Deferred.await(clients).pipe(
          Effect.flatMap(({ internal }) =>
            internal.Outgoing.get(postId, { atLeast: [] }).pipe(Effect.orDie),
          ),
          Effect.map((state): PostState => state ?? { _tag: "Absent" }),
        ),
      current: (postId) =>
        Deferred.await(clients).pipe(
          Effect.flatMap(({ internal }) => internal.PostSnapshot({ postId }).pipe(Effect.orDie)),
        ),
      rule: (ruleId) =>
        Deferred.await(clients).pipe(
          Effect.flatMap(({ internal }) =>
            internal.RuleOutgoing.get(FollowUpRuleId.make(ruleId), { atLeast: [] }).pipe(
              Effect.orDie,
            ),
          ),
          Effect.map((state): RuleState => state ?? { _tag: "Absent" }),
        ),
      timetable: (queueId, headers) =>
        Deferred.await(clients).pipe(
          Effect.flatMap(({ member }) =>
            member.Timetable.get(queueId, { headers, atLeast: [] }).pipe(
              Effect.catchTag(["QueueNotFound", "MissingPermission"], () => Effect.succeed(null)),
              Effect.orDie,
            ),
          ),
          Effect.map((state): QueueState => state ?? { _tag: "Absent" }),
        ),
      dispatch: (call) =>
        Deferred.await(clients).pipe(
          Effect.flatMap(({ internal }) =>
            internal
              .DispatchCall(call, {
                commandId: `dispatch:${call.targetId}/${call.round}/${call.part}/${call.attempt}`,
              })
              .pipe(Effect.orDie),
          ),
          Effect.map(({ reply }) => reply.go),
        ),
      fill: (internal, member) =>
        Deferred.succeed(clients, { internal, member }).pipe(Effect.asVoid),
    }),
  ),
);

/** Hands the reader the publishing model's clients. */
export const fillOutgoing = Layer.effectDiscard(
  Effect.gen(function* () {
    const reader = yield* OutgoingReader;
    const internal = yield* PublishingInternalApi.Client;
    const member = yield* PublishingApi.Client;
    yield* reader.fill(internal, member);
  }),
);

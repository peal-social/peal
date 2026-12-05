import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { FeedId } from "../Feeds/Feed.id.ts";
import { Follows } from "../Feeds/Follows.aggregate.ts";
import { FollowUpRuleId } from "../FollowUps/FollowUpRule.id.ts";
import { RuleCount } from "../FollowUps/RuleCount.aggregate.ts";
import { readPosts } from "../Permissions.ts";
import { RecyclingRuleId } from "../Recycling/RecyclingRule.id.ts";
import { RecyclingRules } from "../Recycling/RecyclingRules.aggregate.ts";
import { Saved, Shelved, Unshelved } from "./Saved.aggregate.ts";

/** The default signature of one scope (`workspace`, `platform:<name>`, `social-account:<id>`). */
export const DefaultSignature = Schema.Struct({ scope: Schema.String, signatureId: Schema.String });
export type DefaultSignature = typeof DefaultSignature.Type;

export const ShelfState = Schema.Struct({
  queue: Schema.Array(Schema.String),
  tag: Schema.Array(Schema.String),
  signature: Schema.Array(Schema.String),
  set: Schema.Array(Schema.String),
  defaultQueue: Schema.NullOr(Schema.String),
  /** Each scope's default signature: a signature is its scope's default when it is listed here. */
  defaultSignatures: Schema.Array(DefaultSignature),
  /** The workspace's feeds, removed ones apart. */
  feed: Schema.Array(FeedId),
  /** Its recycling rules that have not ended. */
  recyclingRule: Schema.Array(RecyclingRuleId),
  /** Its follow-up rules that have not ended. */
  followUpRule: Schema.Array(FollowUpRuleId),
  /** Its recycling rules that ended (stopped, or past their end), oldest first: their cards still answer. */
  endedRecyclingRule: Schema.Array(RecyclingRuleId),
  /** Its follow-up rules that ended, oldest first: their details still answer. */
  endedFollowUpRule: Schema.Array(FollowUpRuleId),
});
export type ShelfState = typeof ShelfState.Type;

const added = <A>(list: ReadonlyArray<A>, id: A): ReadonlyArray<A> =>
  list.includes(id) ? list : [...list, id];
const without = <A>(list: ReadonlyArray<A>, id: A): ReadonlyArray<A> =>
  list.filter((each) => each !== id);

/**
 * What a workspace keeps to write, file and make posts, by kind: the ids of
 * its queues, tags, signatures and social account sets, oldest first, its
 * default queue and each scope's default signature; and the ids of its
 * feeds and of its recycling and follow-up rules that have not ended.
 * What each holds is its own card (`Timetable`, `TagCard`, `SignatureCard`,
 * `SetCard`, `FeedCard`, `RecyclingCard`, `RuleDetails`): this lists them,
 * as the public API and the web app do.
 */
export class Shelf extends Domain.View(
  "Shelf",
  {
    from: [Saved, Follows, RecyclingRules, RuleCount],
    key: Saved,
    keyOf: {
      FeedFollowed: ({ source }) => Saved.ref(source.id),
      Unfollowed: ({ source }) => Saved.ref(source.id),
      ReadAsked: () => undefined,
      RecyclingRuleCounted: ({ source }) => Saved.ref(source.id),
      RecyclingRuleUncounted: ({ source }) => Saved.ref(source.id),
      RuleCounted: ({ source }) => Saved.ref(source.id),
      RuleUncounted: ({ source }) => Saved.ref(source.id),
    },
    middleware: [Session],
    rejects: [MissingPermission],
    state: ShelfState,
    initial: {
      queue: [],
      tag: [],
      signature: [],
      set: [],
      defaultQueue: null,
      defaultSignatures: [],
      feed: [],
      recyclingRule: [],
      followUpRule: [],
      endedRecyclingRule: [],
      endedFollowUpRule: [],
    },
    evolve: {
      Shelved: (s, e: Shelved) => ({ ...s, [e.kind]: added(s[e.kind], e.itemId) }),
      Unshelved: (s, e: Unshelved) => ({
        ...s,
        [e.kind]: without(s[e.kind], e.itemId),
        defaultQueue: e.kind === "queue" && s.defaultQueue === e.itemId ? null : s.defaultQueue,
        defaultSignatures:
          e.kind === "signature"
            ? s.defaultSignatures.filter((each) => each.signatureId !== e.itemId)
            : s.defaultSignatures,
      }),
      DefaultQueueChosen: (s, e) => ({ ...s, defaultQueue: e.queueId }),
      DefaultSignatureChosen: (s, e) => ({
        ...s,
        defaultSignatures: [
          ...s.defaultSignatures.filter((each) => each.scope !== e.scope),
          ...(e.signatureId === null ? [] : [{ scope: e.scope, signatureId: e.signatureId }]),
        ],
      }),
      FeedFollowed: (s, e) => ({ ...s, feed: added(s.feed, e.feedId) }),
      Unfollowed: (s, e) => ({ ...s, feed: without(s.feed, e.feedId) }),
      RecyclingRuleCounted: (s, e) => ({
        ...s,
        recyclingRule: added(s.recyclingRule, e.ruleId),
        endedRecyclingRule: without(s.endedRecyclingRule, e.ruleId),
      }),
      RecyclingRuleUncounted: (s, e) => ({
        ...s,
        recyclingRule: without(s.recyclingRule, e.ruleId),
        endedRecyclingRule: added(s.endedRecyclingRule, e.ruleId),
      }),
      RuleCounted: (s, e) => ({ ...s, followUpRule: added(s.followUpRule, e.ruleId) }),
      RuleUncounted: (s, e) => ({
        ...s,
        followUpRule: without(s.followUpRule, e.ruleId),
        endedFollowUpRule: added(s.endedFollowUpRule, e.ruleId),
      }),
    },
    // 1: feeds, recycling and follow-up rules, and the default signatures.
    // 2: the rules that ended.
    version: 2,
  },
  {
    description:
      "The ids of a workspace's queues, tags, signatures and social account sets, its default queue and each scope's default signature, and the ids of its feeds and of its recycling and follow-up rules, those that have not ended and those that have. Needs post:read.",
  },
) {}

/** Whether the signature is its scope's default, as the shelf says. */
export const isDefaultSignature = (
  shelf: Pick<ShelfState, "defaultSignatures">,
  signatureId: string,
): boolean => shelf.defaultSignatures.some((each) => each.signatureId === signatureId);

/** A member of that workspace with post:read. */
export const ShelfLive = Shelf.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readPosts, request.key.id);
    }),
  ),
);

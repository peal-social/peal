import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Defaults } from "../Defaults/Defaults.aggregate.ts";
import type { DefaultsSet } from "../Defaults/SetDefaults.command.ts";
import type { FeedStarted } from "../Feeds/CreateFeed.command.ts";
import { Feed } from "../Feeds/Feed.aggregate.ts";
import { FeedId } from "../Feeds/Feed.id.ts";
import type { FollowUpArmed } from "../FollowUps/ArmFollowUp.command.ts";
import { FollowUp } from "../FollowUps/FollowUp.aggregate.ts";
import { FollowUpId } from "../FollowUps/FollowUp.id.ts";
import { FollowUpRule } from "../FollowUps/FollowUpRule.aggregate.ts";
import { FollowUpRuleId, ScopeKey, scopeKeyOf } from "../FollowUps/FollowUpRule.id.ts";
import type { FollowUpRuleStarted } from "../FollowUps/StartFollowUpRule.command.ts";
import { Import } from "../Import/Import.aggregate.ts";
import { ImportId } from "../Import/Import.id.ts";
import type { ImportAccepted } from "../Import/ImportPosts.command.ts";
import type { QueueCreated } from "../Queue/CreateQueue.command.ts";
import { Queue } from "../Queue/Queue.aggregate.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { RecyclingRule } from "../Recycling/RecyclingRule.aggregate.ts";
import { RecyclingRuleId } from "../Recycling/RecyclingRule.id.ts";
import type { RecyclingStarted } from "../Recycling/StartRecycling.command.ts";
import { Name, type NameTaken } from "../Saved/Name.aggregate.ts";
import { NameKey } from "../Saved/Name.id.ts";
import type { SocialAccountSetCreated } from "../Set/CreateSocialAccountSet.command.ts";
import { SocialAccountSet } from "../Set/SocialAccountSet.aggregate.ts";
import { SocialAccountSetId } from "../Set/SocialAccountSet.id.ts";
import type { SignatureCreated } from "../Signature/CreateSignature.command.ts";
import { Signature } from "../Signature/Signature.aggregate.ts";
import { SignatureId } from "../Signature/Signature.id.ts";
import type { TagCreated } from "../Tag/CreateTag.command.ts";
import { Tag } from "../Tag/Tag.aggregate.ts";
import { TagId } from "../Tag/Tag.id.ts";

export const HoldingsState = Schema.Struct({
  feeds: Schema.Array(FeedId),
  followUpRules: Schema.Array(Schema.Struct({ ruleId: FollowUpRuleId, scopeKey: ScopeKey })),
  followUps: Schema.Array(FollowUpId),
  recyclingRules: Schema.Array(Schema.Struct({ ruleId: RecyclingRuleId, sourcePostId: PostId })),
  queues: Schema.Array(QueueId),
  imports: Schema.Array(ImportId),
  defaults: Schema.Array(SocialAccountId),
  tags: Schema.Array(TagId),
  signatures: Schema.Array(SignatureId),
  sets: Schema.Array(SocialAccountSetId),
  names: Schema.Array(NameKey),
});
export type HoldingsState = typeof HoldingsState.Type;

/** A workspace that had nothing. */
export const noHoldings: HoldingsState = {
  feeds: [],
  followUpRules: [],
  followUps: [],
  recyclingRules: [],
  queues: [],
  imports: [],
  defaults: [],
  tags: [],
  signatures: [],
  sets: [],
  names: [],
};

const added = <A>(list: ReadonlyArray<A>, id: A): ReadonlyArray<A> =>
  list.includes(id) ? list : [...list, id];

/** The workspace a name key is in: `<workspaceId>/<kind>/<name>`. */
const workspaceOfName = (nameKey: string): WorkspaceId =>
  WorkspaceId.make(nameKey.slice(0, nameKey.indexOf("/")));

/**
 * Every automation and saved thing a workspace ever had, by id, removed
 * ones too, whose histories still say what they held: its feeds, its
 * follow-up rules (with the post or social account each followed) and the
 * follow-ups they armed, its recycling rules (with their source), its
 * queues, imports, social accounts' default options, tags, signatures,
 * sets and the names it gave them. What a workspace's erasure removes.
 * Ids only. Internal.
 */
export class Holdings extends Domain.View(
  "Holdings",
  {
    from: [
      Feed,
      FollowUpRule,
      FollowUp,
      RecyclingRule,
      Queue,
      Import,
      Defaults,
      Tag,
      Signature,
      SocialAccountSet,
      Name,
    ],
    key: WorkspaceId,
    keyOf: {
      FeedStarted: ({ event }) => event.workspaceId,
      FollowUpRuleStarted: ({ event }) => event.workspaceId,
      FollowUpArmed: ({ event }) => event.workspaceId,
      RecyclingStarted: ({ event }) => event.workspaceId,
      QueueCreated: ({ event }) => event.workspaceId,
      ImportAccepted: ({ event }) => event.workspaceId,
      DefaultsSet: ({ event }) => event.workspaceId,
      TagCreated: ({ event }) => event.workspaceId,
      SignatureCreated: ({ event }) => event.workspaceId,
      SocialAccountSetCreated: ({ event }) => event.workspaceId,
      NameTaken: ({ source }) => workspaceOfName(source.id),
    },
    state: HoldingsState,
    initial: noHoldings,
    evolve: {
      FeedStarted: (s, _: FeedStarted, { source }) => ({
        ...s,
        feeds: added(s.feeds, FeedId.make(source.id)),
      }),
      FollowUpRuleStarted: (s, e: FollowUpRuleStarted, { source }) =>
        s.followUpRules.some((rule) => rule.ruleId === source.id)
          ? s
          : {
              ...s,
              followUpRules: [
                ...s.followUpRules,
                {
                  ruleId: FollowUpRuleId.make(source.id),
                  scopeKey: scopeKeyOf(e.workspaceId, e.scope),
                },
              ],
            },
      FollowUpArmed: (s, _: FollowUpArmed, { source }) => ({
        ...s,
        followUps: added(s.followUps, FollowUpId.make(source.id)),
      }),
      RecyclingStarted: (s, e: RecyclingStarted, { source }) =>
        s.recyclingRules.some((rule) => rule.ruleId === source.id)
          ? s
          : {
              ...s,
              recyclingRules: [
                ...s.recyclingRules,
                { ruleId: RecyclingRuleId.make(source.id), sourcePostId: e.sourcePostId },
              ],
            },
      QueueCreated: (s, _: QueueCreated, { source }) => ({
        ...s,
        queues: added(s.queues, QueueId.make(source.id)),
      }),
      ImportAccepted: (s, _: ImportAccepted, { source }) => ({
        ...s,
        imports: added(s.imports, ImportId.make(source.id)),
      }),
      DefaultsSet: (s, _: DefaultsSet, { source }) => ({
        ...s,
        defaults: added(s.defaults, SocialAccountId.make(source.id)),
      }),
      TagCreated: (s, _: TagCreated, { source }) => ({
        ...s,
        tags: added(s.tags, TagId.make(source.id)),
      }),
      SignatureCreated: (s, _: SignatureCreated, { source }) => ({
        ...s,
        signatures: added(s.signatures, SignatureId.make(source.id)),
      }),
      SocialAccountSetCreated: (s, _: SocialAccountSetCreated, { source }) => ({
        ...s,
        sets: added(s.sets, SocialAccountSetId.make(source.id)),
      }),
      NameTaken: (s, _: NameTaken, { source }) => ({
        ...s,
        names: added(s.names, NameKey.make(source.id)),
      }),
    },
  },
  {
    description:
      "Every automation and saved thing a workspace had, by id: what its erasure removes.",
  },
) {}

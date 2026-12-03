import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Starter } from "../Post/Behalf.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { TargetOptionsSchema } from "../Rules/TargetOptions.ts";
import { FeedAddress } from "./Address.ts";
import { FeedId } from "./Feed.id.ts";
import { FeedAddressRefused } from "./FeedAddressRefused.rejection.ts";
import { FeedTemplateInvalid } from "./FeedTemplateInvalid.rejection.ts";
import { FeedReadsLimited, FeedFollowed, ReadAsked, TooManyFeeds } from "./Follows.aggregate.ts";

/**
 * How a feed's items become posts: drafts, or posts on a queue's next free
 * time (the queue named, or the workspace's default when none is).
 */
export const Mode = Schema.Union([
  Schema.TaggedStruct("Draft", {}),
  Schema.TaggedStruct("Queue", { queueId: Schema.NullOr(QueueId) }),
]);
export type Mode = typeof Mode.Type;

/** A social account a feed's posts go to, with the options they take there. */
export const FeedSocialAccount = Schema.Struct({
  socialAccountId: SocialAccountId,
  options: Schema.optionalKey(TargetOptionsSchema),
});
export type FeedSocialAccount = typeof FeedSocialAccount.Type;

/** The social accounts a feed's posts go to: one at least, each once. */
export const FeedSocialAccounts = Schema.Array(FeedSocialAccount).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(50),
  Schema.makeFilter(
    (socialAccounts: ReadonlyArray<FeedSocialAccount>) =>
      new Set(socialAccounts.map((each) => each.socialAccountId)).size === socialAccounts.length,
    {
      expected: "each social account once",
    },
  ),
);

/** What a member writes of a feed beside its address. */
export const FeedDetails = {
  mode: Mode,
  socialAccounts: FeedSocialAccounts,
  // Placeholders `{title}`, `{link}` and `{summary}`; the workspace's own text.
  template: Schema.String.check(Schema.isMaxLength(4000)),
};

/** Another feed already has this id. */
export class FeedExists extends Domain.Rejection(
  "FeedExists",
  { feedId: FeedId },
  { httpApiStatus: 409, description: "A feed already has this id." },
) {}

/**
 * A member started following a feed. Its address may hold a site's token:
 * it is the workspace's own, never logged but by its host. What the feed
 * holds now is never made: the first read is a baseline.
 */
export class FeedStarted extends Domain.Event("FeedStarted", {
  workspaceId: WorkspaceId,
  address: FeedAddress,
  ...FeedDetails,
  starter: Starter,
}) {}

/**
 * Follow a web feed (RSS, Atom or JSON Feed): read every hour, each item
 * that appears from now on becomes a draft, or a post on a queue, as the
 * template writes it, acting as the member who started it.
 */
export class CreateFeed extends Domain.Command(
  "CreateFeed",
  {
    middleware: [Session, Audited],
    input: { feedId: FeedId, workspaceId: WorkspaceId, address: FeedAddress, ...FeedDetails },
    events: [FeedStarted, FeedFollowed, ReadAsked],
    rejects: [
      MissingPermission,
      FeedExists,
      FeedAddressRefused,
      FeedTemplateInvalid,
      TooManyFeeds,
      FeedReadsLimited,
    ],
    reply: { status: Schema.Literals(["active", "paused", "stopped"]) },
  },
  {
    description:
      "Follows a web feed (RSS 2.0, Atom 1.0 or JSON Feed 1.1) at an HTTPS address: read every hour, each item that appears from now on becomes a draft, or a post on a queue's next free time, written by the template from `{title}`, `{link}` and `{summary}`, 3 a read and 12 a day at most. What the feed holds now is never made. A workspace follows 10 feeds, and its members' addresses are read 30 times an hour. Needs post:create, and post:schedule for a queue.",
  },
) {}

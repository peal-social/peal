import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Content } from "./Content.ts";
import { Standing } from "./Standing.ts";
import { Destination } from "./Target.ts";

/** The most social accounts one post goes to. */
export const maxTargets = 50;

/** The social accounts a post goes to: one target each, at least one. */
export const Destinations = Schema.Array(Destination).check(Schema.isMinLength(1), Schema.isMaxLength(maxTargets));

/** Another post already has this id. */
export class PostExists extends Domain.Rejection(
  "PostExists",
  { postId: PostId },
  { httpApiStatus: 409, description: "A post already has this id." },
) {}

/** The post names a social account, or a target id, twice. */
export class DuplicateSocialAccount extends Domain.Rejection(
  "DuplicateSocialAccount",
  {},
  { httpApiStatus: 400, description: "The post names a social account, or a target id, more than once." },
) {}

/** A member wrote a post: a draft, with one target on each social account it names. */
export class PostCreated extends Domain.Event("PostCreated", {
  workspaceId: WorkspaceId,
  authorId: Schema.NullOr(UserId),
  content: Content,
  targets: Schema.Array(Destination),
}) {}

/** Write a draft for some of the workspace's social accounts. */
export class CreatePost extends Domain.Command(
  "CreatePost",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, workspaceId: WorkspaceId, content: Content, targets: Destinations },
    events: [PostCreated],
    rejects: [MissingPermission, PostExists, DuplicateSocialAccount, ContentRejected],
    reply: Standing,
  },
  {
    description:
      "Writes a draft for some of the workspace's social accounts, one target each. A draft is checked only when it gets a time. Needs post:create.",
  },
) {}

/** Whether the destinations name a social account or a target twice. */
export const repeats = (targets: ReadonlyArray<Destination>): boolean =>
  new Set(targets.map((target) => target.socialAccountId)).size !== targets.length ||
  new Set(targets.map((target) => target.targetId)).size !== targets.length;

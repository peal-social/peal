import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { LookUp } from "../Rules/LookUp.middleware.ts";
import { Content } from "./Content.ts";
import { Origin } from "./Origin.ts";
import { Standing } from "./Standing.ts";
import { Destination } from "./Target.ts";

/** The most social accounts one post goes to. */
export const maxTargets = 50;

/** The social accounts a post that gets a time goes to: one target each, at least one. */
export const Destinations = Schema.Array(Destination).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxTargets),
);

/**
 * The social accounts a draft goes to: none yet, as a draft may be written
 * before its accounts are chosen; it needs one to get a time.
 */
export const DraftDestinations = Schema.Array(Destination).check(Schema.isMaxLength(maxTargets));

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
  {
    httpApiStatus: 400,
    description: "The post names a social account, or a target id, more than once.",
  },
) {}

/**
 * A member wrote a post: a draft, with one target on each social account it
 * names (none yet, for a draft). `via` is how they reached Peal, when known.
 */
export class PostCreated extends Domain.Event("PostCreated", {
  workspaceId: WorkspaceId,
  authorId: Schema.NullOr(UserId),
  content: Content,
  targets: Schema.Array(Destination),
  via: Schema.optionalKey(Origin),
  // Its links go out shortened, through the short links model.
  shortenLinks: Schema.optionalKey(Schema.Boolean),
  // The workspace's default signatures, asked for, changed a text.
  signed: Schema.optionalKey(Schema.Boolean),
}) {}

/** What writing a post answers: where it stands, and whether the default signatures changed a text. */
export const Created = {
  ...Standing,
  /** The default signatures were asked for and changed a text: what the post says is not what was sent. */
  signed: Schema.Boolean,
};

/**
 * Write a draft for some of the workspace's social accounts, or none yet.
 * `defaultSignatures` signs it with the workspace's default signatures
 * (`Signature/Signing.ts`): each social account's own, or its platform's,
 * and the workspace's, as `Creating` decides from the workspace's saved
 * things; never asked, nothing is signed.
 */
export class CreatePost extends Domain.Command(
  "CreatePost",
  {
    middleware: [Session, Audited, LookUp],
    input: {
      postId: PostId,
      workspaceId: WorkspaceId,
      content: Content,
      targets: DraftDestinations,
      // Whether its links go out shortened; the workspace's default when left out.
      shortenLinks: Schema.optionalKey(Schema.Boolean),
      defaultSignatures: Schema.optionalKey(Schema.Boolean),
    },
    events: [PostCreated],
    rejects: [MissingPermission, PostExists, DuplicateSocialAccount, ContentRejected],
    reply: Created,
  },
  {
    description:
      "Writes a draft for some of the workspace's social accounts, one target each, or for none yet. `defaultSignatures` signs it with the workspace's default signatures (each account's own or its platform's, and the workspace's), under its last part; `signed` in the answer says a text changed. A draft is checked only when it gets a time. Needs post:create.",
  },
) {}

/** Whether the destinations name a social account or a target twice. */
export const repeats = (targets: ReadonlyArray<Destination>): boolean =>
  new Set(targets.map((target) => target.socialAccountId)).size !== targets.length ||
  new Set(targets.map((target) => target.targetId)).size !== targets.length;

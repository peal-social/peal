import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { Content } from "./Content.ts";
import { DraftDestinations, DuplicateSocialAccount } from "./CreatePost.command.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Standing } from "./Standing.ts";
import { Destination } from "./Target.ts";

/**
 * A member changed a post: what it says, and the social accounts it goes
 * to. A draft, or a post with a time changed in the same step as it is
 * given its time again (`RevisePost`): then `released` names the files it
 * held that it shows no more, which `Holding` lets go, and `leftSocialAccounts`
 * the social accounts it no longer goes to, whose fingerprints of it
 * `Release` drops.
 */
export class PostEdited extends Domain.Event("PostEdited", {
  content: Content,
  targets: Schema.Array(Destination),
  released: MediaAssetId.pipe(Schema.Array, Schema.optionalKey),
  leftSocialAccounts: SocialAccountId.pipe(Schema.Array, Schema.optionalKey),
  // Whether its links go out shortened, when the change says.
  shortenLinks: Schema.optionalKey(Schema.Boolean),
}) {}

/**
 * Change a draft. A post with a time changes through `RevisePost`, which
 * gives it its time again in the same step, so what an approval covered,
 * or a deadline was armed for, never changes under them.
 */
export class EditPost extends Domain.Command(
  "EditPost",
  {
    middleware: [Session, Audited],
    input: {
      postId: PostId,
      content: Content,
      targets: DraftDestinations,
      shortenLinks: Schema.optionalKey(Schema.Boolean),
    },
    events: [PostEdited],
    rejects: [
      MissingPermission,
      PostNotFound,
      InvalidTransition,
      DuplicateSocialAccount,
      ContentRejected,
    ],
    reply: Standing,
  },
  {
    description:
      "Replaces what a draft says and the social accounts it goes to. Only a draft changes: change a post with a time with RevisePost, which keeps it scheduled. Needs post:update.",
  },
) {}

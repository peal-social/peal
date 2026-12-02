import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, SocialPlatform } from "../Platform.ts";
import { ConnectLinkId } from "./ConnectLink.id.ts";
import { ReturnOrigins } from "./ReturnOrigins.middleware.ts";
import { ReturnUrlRefused } from "./ReturnUrlRefused.rejection.ts";
import { maxHours, minHours } from "./Rules.ts";

/** The language a link's page opens in. */
export const Locale = Schema.Literals(["en", "fr"]);

/** The workspace has as many links waiting as it may: revoke one, or let one run out. */
export class TooManyLinks extends Domain.Rejection(
  "TooManyLinks",
  { max: Schema.Int },
  { httpApiStatus: 409, description: "The workspace has as many connect links waiting as it may." },
) {}

/** A chat is connected with a secret its member pastes, never through a link. */
export class NotSupported extends Domain.Rejection(
  "NotSupported",
  { platform: SocialPlatform },
  { httpApiStatus: 400, description: "Connect links do not connect chats." },
) {}

/**
 * A member made a link that lets whoever holds it connect an account of
 * each platform, in order, to the workspace, without a Peal account, until
 * `expiresAt`. `accountId`, when set, is the one account it connects
 * again. `returnUrl` is where its page sends them once done; the server
 * accepts it only on an origin the workspace's partner registered.
 */
export class LinkCreated extends Domain.Event("LinkCreated", {
  workspaceId: WorkspaceId,
  platforms: Schema.NonEmptyArray(SocialPlatform),
  accountId: Schema.NullOr(SocialAccountId),
  login: Schema.NullOr(Login),
  expiresAt: Schema.DateTimeUtc,
  returnUrl: Schema.NullOr(Schema.String),
  locale: Schema.NullOr(Locale),
  createdBy: UserId,
}) {}

/** One of the workspace's places for links waiting is this link's. */
export class LinkSlotTaken extends Domain.Event("LinkSlotTaken", { linkId: ConnectLinkId }) {}

/**
 * Make a connect link for someone who owns social accounts and has no Peal
 * account. The server draws its token, keeps only its digest as the link's
 * id, checks `returnUrl` against the partner's origins, and gives the
 * address once. `LinkCreation` decides it with the workspace's places for
 * links, 100 waiting at most.
 */
export class CreateLink extends Domain.Command(
  "CreateLink",
  {
    middleware: [Session, Audited, ReturnOrigins],
    input: {
      linkId: ConnectLinkId,
      workspaceId: WorkspaceId,
      platforms: Schema.NonEmptyArray(SocialPlatform),
      accountId: Schema.NullOr(SocialAccountId),
      login: Schema.NullOr(Login),
      hours: Schema.Int.check(Schema.isBetween({ minimum: minHours, maximum: maxHours })),
      returnUrl: Schema.NullOr(Schema.String),
      locale: Schema.NullOr(Locale),
    },
    events: [LinkCreated, LinkSlotTaken],
    rejects: [MissingPermission, TooManyLinks, NotSupported, ReturnUrlRefused],
    reply: { expiresAt: Schema.DateTimeUtc },
  },
  {
    description:
      "Makes a connect link: whoever holds its address connects an account of each platform named, or connects one account again, to the workspace without a Peal account, for 1 to 720 hours (a week unless told). A workspace has 100 links waiting at most. Needs social-accounts:connect.",
  },
) {}

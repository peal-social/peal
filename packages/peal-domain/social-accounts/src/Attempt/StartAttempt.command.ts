import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform } from "../Platform.ts";
import { AttemptId } from "./Attempt.id.ts";
import { InvalidConnectState } from "./InvalidConnectState.rejection.ts";

/** How long a member has to sign in on the platform and come back: platforms keep their requests minutes, not hours. */
export const attemptLifetime = 15 * 60 * 1000;

/**
 * A member left for a platform's sign-in, bound to them, their workspace
 * and the platform, until `expiresAt`. `accountId` is the account it
 * connects again, if any; `instance` the server the account lives on, for
 * platforms with many (Mastodon).
 */
export class AttemptStarted extends Domain.Event("AttemptStarted", {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  instance: Schema.NullOr(Schema.NonEmptyString),
  accountId: Schema.NullOr(SocialAccountId),
  startedBy: UserId,
  expiresAt: Schema.DateTimeUtc,
}) {}

/**
 * Start a member's sign-in on a platform. The server sends it with the
 * member's session when it sends them to the platform, under the digest
 * of the state it drew.
 */
export class StartAttempt extends Domain.Command(
  "StartAttempt",
  {
    middleware: [Session, Audited],
    input: {
      attemptId: AttemptId,
      workspaceId: WorkspaceId,
      platform: Platform,
      login: Schema.NullOr(Login),
      instance: Schema.NullOr(Schema.NonEmptyString),
      accountId: Schema.NullOr(SocialAccountId),
    },
    events: [AttemptStarted],
    rejects: [MissingPermission, InvalidConnectState],
    reply: { expiresAt: Schema.DateTimeUtc },
  },
  {
    description:
      "Starts a member's sign-in on a platform, to connect an account or connect one again, for 15 minutes. Needs social-accounts:connect.",
  },
) {}

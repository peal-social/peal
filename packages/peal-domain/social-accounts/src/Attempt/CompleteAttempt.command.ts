import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform } from "../Platform.ts";
import { AttemptId } from "./Attempt.id.ts";
import { InvalidConnectState } from "./InvalidConnectState.rejection.ts";

/** The platform called back for the sign-in, and its starter came back with it: it is used, and removed. */
export class AttemptCompleted extends Domain.Event("AttemptCompleted", {}) {}

/**
 * Finish a sign-in when the platform calls back: only its starter, in its
 * workspace, for its platform, before it ran out, and once. The server
 * sends it with the member's session before it exchanges the platform's
 * code, and answers from the reply what the sign-in was for.
 */
export class CompleteAttempt extends Domain.Command(
  "CompleteAttempt",
  {
    middleware: [Session, Audited],
    input: { attemptId: AttemptId, platform: Platform },
    events: [AttemptCompleted],
    rejects: [InvalidConnectState],
    reply: {
      workspaceId: WorkspaceId,
      platform: Platform,
      login: Schema.NullOr(Login),
      instance: Schema.NullOr(Schema.String),
      accountId: Schema.NullOr(SocialAccountId),
    },
  },
  {
    description:
      "Finishes a member's sign-in when the platform calls back: only the member who started it, once, within 15 minutes. Answers the workspace, platform, way in, server and account it was for.",
  },
) {}

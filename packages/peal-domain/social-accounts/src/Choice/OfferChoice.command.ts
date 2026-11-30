import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InvalidConnectState } from "../Attempt/InvalidConnectState.rejection.ts";
import { Login, Platform } from "../Platform.ts";
import { ChoiceId } from "./Choice.id.ts";
import { Option } from "./Option.ts";

/** How long a member has to pick: as long as a sign-in lasts. */
export const choiceLifetime = 15 * 60 * 1000;

/**
 * A sign-in reached several accounts, offered to the member who signed in,
 * in their workspace, until `expiresAt`. Their profiles are personal data:
 * the choice is removed once made or run out.
 */
export class ChoiceOffered extends Domain.Event("ChoiceOffered", {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  offeredTo: UserId,
  expiresAt: Schema.DateTimeUtc,
  options: Schema.Array(Option),
}) {}

/**
 * Offer the member who signed in the accounts the sign-in reached, to
 * pick those to connect. The server sends it with the member's session,
 * once their token sets wait in the `Tokens` store under the choice.
 */
export class OfferChoice extends Domain.Command(
  "OfferChoice",
  {
    middleware: [Session],
    input: {
      choiceId: ChoiceId,
      workspaceId: WorkspaceId,
      platform: Platform,
      login: Schema.NullOr(Login),
      options: Schema.NonEmptyArray(Option),
    },
    events: [ChoiceOffered],
    rejects: [MissingPermission, InvalidConnectState],
    reply: { expiresAt: Schema.DateTimeUtc },
  },
  {
    description:
      "Offers the member who signed in the accounts their sign-in reached, to pick from for 15 minutes. Needs social-accounts:connect.",
  },
) {}

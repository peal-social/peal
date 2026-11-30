import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AccountLookup } from "./AccountLookup.middleware.ts";
import { MessagesTurnedOff } from "./MessagesTurnedOff.event.ts";
import { SocialAccountNotFound } from "./SocialAccountNotFound.rejection.ts";

/**
 * Turn a social account's messages off: no longer read, and its conversations
 * forgotten at once. In person (`messages:manage`). Already off, it records
 * nothing.
 */
export class TurnOffMessages extends Domain.Command(
  "TurnOffMessages",
  {
    middleware: [Session, Audited, AccountLookup],
    input: { socialAccountId: SocialAccountId },
    events: [MessagesTurnedOff],
    rejects: [MissingPermission, PersonRequired, SocialAccountNotFound],
  },
  {
    description:
      "Turns a social account's direct messages off: Peal stops reading them and forgets its conversations. In person only. Needs messages:manage.",
  },
) {}

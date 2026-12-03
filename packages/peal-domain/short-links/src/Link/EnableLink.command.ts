import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { ShortCode } from "./Link.id.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { LinkStatus } from "./LinkStatus.ts";

/** Staff turned the link on again, for `reason`. */
export class LinkEnabled extends Domain.Event("LinkEnabled", {
  by: Schema.String,
  reason: StaffReason,
}) {}

/** Turn a short link staff turned off back on, saying why. Staff only; kept in the staff's audit log. */
export class EnableLink extends Domain.Command(
  "EnableLink",
  {
    middleware: [Session, Audited],
    input: { code: ShortCode, reason: StaffReason },
    events: [LinkEnabled],
    rejects: [StaffOnly, LinkNotFound],
    // The link as it now stands.
    reply: LinkStatus,
  },
  {
    description:
      "Turns a short link staff turned off back on, so it redirects again. Staff only, with a reason, which the staff's audit log keeps. A link already on stays on and nothing is recorded.",
  },
) {}

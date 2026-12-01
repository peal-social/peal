import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { ShortCode } from "./Link.id.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { LinkStatus } from "./LinkStatus.ts";

/** Staff turned the link off, for `reason`: it answers 410 and counts nothing. */
export class LinkDisabled extends Domain.Event("LinkDisabled", {
  by: Schema.String,
  reason: StaffReason,
}) {}

/** Turn a short link off after a report about it, saying why. Staff only; kept in the staff's audit log. */
export class DisableLink extends Domain.Command(
  "DisableLink",
  {
    middleware: [Session, Audited],
    input: { code: ShortCode, reason: StaffReason },
    events: [LinkDisabled],
    rejects: [StaffOnly, LinkNotFound],
    // The link as it now stands.
    reply: LinkStatus,
  },
  {
    description:
      "Turns a short link off, so it answers 410 Gone and records no click. Staff only, with a reason, which the staff's audit log keeps. A link already off stays off and nothing is recorded.",
  },
) {}

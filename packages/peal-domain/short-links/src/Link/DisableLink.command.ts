import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Session } from "peal-domain-shared/Session.middleware";
import { ShortCode } from "./Link.id.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { LinkStatus } from "./LinkStatus.ts";

/** Staff turned the link off: it answers 410 and counts nothing. */
export class LinkDisabled extends Domain.Event("LinkDisabled", { by: Schema.String }) {}

/** Turn a short link off after a report about it. Staff only. */
export class DisableLink extends Domain.Command(
  "DisableLink",
  {
    middleware: [Session],
    input: { code: ShortCode },
    events: [LinkDisabled],
    rejects: [StaffOnly, LinkNotFound],
    // The link as it now stands.
    reply: LinkStatus,
  },
  {
    description:
      "Turns a short link off, so it answers 410 Gone and records no click. Staff only. A link already off stays off and nothing is recorded.",
  },
) {}

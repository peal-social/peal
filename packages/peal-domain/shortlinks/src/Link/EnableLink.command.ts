import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Session } from "peal-domain-shared/Session.middleware";
import { ShortCode } from "./Link.id.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { LinkStatus } from "./LinkStatus.ts";

/** Staff turned the link on again. */
export class LinkEnabled extends Domain.Event("LinkEnabled", { by: Schema.String }) {}

/** Turn a short link staff turned off back on. Staff only. */
export class EnableLink extends Domain.Command(
  "EnableLink",
  {
    middleware: [Session],
    input: { code: ShortCode },
    events: [LinkEnabled],
    rejects: [StaffOnly, LinkNotFound],
    // The link as it now stands.
    reply: LinkStatus,
  },
  {
    description:
      "Turns a short link staff turned off back on, so it redirects again. Staff only. A link already on stays on and nothing is recorded.",
  },
) {}

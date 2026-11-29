import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Session } from "peal-domain-shared/Session.middleware";
import { ShortCode } from "./ShortLink.id.ts";
import { ShortLinkNotFound } from "./ShortLinkNotFound.rejection.ts";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { ShortLinkStanding } from "./ShortLinkStanding.ts";

/** Staff turned the link off: it answers 410 and counts nothing. */
export class ShortLinkDisabled extends Domain.Event("ShortLinkDisabled", { by: Schema.String }) {}

/** Turn a short link off after a report about it. Staff only. */
export class DisableShortLink extends Domain.Command(
  "DisableShortLink",
  {
    middleware: [Session],
    input: { code: ShortCode },
    events: [ShortLinkDisabled],
    rejects: [StaffOnly, ShortLinkNotFound],
    // The link as it now stands.
    reply: ShortLinkStanding,
  },
  {
    description:
      "Turns a short link off, so it answers 410 Gone and counts no visit. Staff only. A link already off stays off and nothing is recorded.",
  },
) {}

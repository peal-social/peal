import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Session } from "../Session.middleware.ts";
import { ShortCode } from "../ShortCode.ts";
import { ShortLinkNotFound } from "./ShortLinkNotFound.rejection.ts";
import { StaffOnly } from "./StaffOnly.rejection.ts";

/** Staff turned the link on again. */
export class ShortLinkEnabled extends Domain.Event("ShortLinkEnabled", { by: Schema.String }) {}

/** Turn a short link staff turned off back on. Staff only. */
export class EnableShortLink extends Domain.Command(
  "EnableShortLink",
  {
    middleware: [Session],
    input: { code: ShortCode },
    events: [ShortLinkEnabled],
    rejects: [StaffOnly, ShortLinkNotFound],
  },
  {
    description:
      "Turns a short link staff turned off back on, so it redirects again. Staff only. A link already on stays on and nothing is recorded.",
  },
) {}

import * as Domain from "@alchemy.run/domain";
import { LinkId } from "./Link.id.ts";

/** The link's time ran out. */
export class LinkExpired extends Domain.Event("LinkExpired", {}) {}

/**
 * End a link whose time ran out: the deadline `Expiry` arms when it is
 * made. A link revoked meanwhile, or one fired early, changes nothing.
 */
export class ExpireLink extends Domain.Command(
  "ExpireLink",
  { input: { linkId: LinkId }, events: [LinkExpired] },
  { description: "Ends a link whose time ran out." },
) {}

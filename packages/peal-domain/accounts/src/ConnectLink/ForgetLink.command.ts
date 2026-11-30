import * as Domain from "@alchemy.run/domain";
import { ConnectLinkId } from "./ConnectLink.id.ts";

/** The link has been over for 30 days: it is removed next. */
export class LinkForgotten extends Domain.Event("LinkForgotten", {}) {}

/**
 * The retention deadline of a link, armed by `LinkLifetime` 30 days after
 * it ended. Never refused; a link still waiting records nothing.
 */
export class ForgetLink extends Domain.Command(
  "ForgetLink",
  {
    input: { linkId: ConnectLinkId },
    events: [LinkForgotten],
  },
  { description: "Marks a connect link over for 30 days as forgotten, so it is removed." },
) {}

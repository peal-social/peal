import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialPlatform } from "../Platform.ts";
import { ConnectLinkId } from "./ConnectLink.id.ts";
import { LinkUnusable } from "./LinkUnusable.rejection.ts";

/**
 * The browser that started the link's sign-in at `platform` came back
 * from the platform while the link was open: what that sign-in connects
 * from now on is the link's, and is recorded even if the link is taken
 * back, runs out or is started by another browser before it is.
 */
export class LinkContinued extends Domain.Event("LinkContinued", {
  platform: SocialPlatform,
  browser: Schema.String,
}) {}

/**
 * Go on with a link's sign-in once the platform answered, before anything
 * is connected: the link must still be open, and `browser` the one that
 * started its sign-in at `platform`. The server sends it before the
 * platform sees the code (or the secret), and connects nothing when it is
 * refused. Sent again by the same browser, it records nothing more.
 */
export class ContinueLink extends Domain.Command(
  "ContinueLink",
  {
    input: { linkId: ConnectLinkId, platform: SocialPlatform, browser: Schema.String },
    events: [LinkContinued],
    rejects: [LinkUnusable],
  },
  {
    description:
      "Goes on with a connect link's sign-in once the platform answered: only while the link is open, for the browser that started it.",
  },
) {}

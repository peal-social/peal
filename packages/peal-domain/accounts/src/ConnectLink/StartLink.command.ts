import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialPlatform } from "../Platform.ts";
import { ConnectLinkId } from "./ConnectLink.id.ts";
import { LinkUnusable } from "./LinkUnusable.rejection.ts";

/**
 * A browser started the link's sign-in at `platform`: that browser alone
 * finishes it, and one that started before no longer does. `browser` is
 * the digest of the nonce its cookie holds; `starts` how many sign-ins the
 * link started so far, all platforms together.
 */
export class LinkStarted extends Domain.Event("LinkStarted", {
  platform: SocialPlatform,
  browser: Schema.String,
  starts: Schema.Int,
}) {}

/**
 * Start a link's sign-in at one of the platforms it still waits on. The
 * server sends it from the hosted page, once the link's token matched,
 * with the digest of the nonce it set in the visitor's cookie.
 */
export class StartLink extends Domain.Command(
  "StartLink",
  {
    input: { linkId: ConnectLinkId, platform: SocialPlatform, browser: Schema.String },
    events: [LinkStarted],
    rejects: [LinkUnusable],
    reply: { starts: Schema.Int },
  },
  {
    description:
      "Starts a connect link's sign-in at one of the platforms it waits on, for one browser. A link starts 20 sign-ins at most.",
  },
) {}

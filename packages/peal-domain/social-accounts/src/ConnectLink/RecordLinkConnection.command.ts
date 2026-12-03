import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SocialPlatform } from "../Platform.ts";
import { ConnectLinkId } from "./ConnectLink.id.ts";
import { LinkUnusable } from "./LinkUnusable.rejection.ts";

/** The link's sign-in at `platform` connected these accounts: that platform is done. */
export class LinkProgressed extends Domain.Event("LinkProgressed", {
  platform: SocialPlatform,
  accountIds: Schema.Array(SocialAccountId),
}) {}

/**
 * Every platform the link named connected: it is used, for good. Its
 * workspace's partner hears it with the accounts it connected.
 */
export class LinkCompleted extends Domain.Event("LinkCompleted", {
  workspaceId: WorkspaceId,
  accountIds: Schema.Array(SocialAccountId),
}) {}

/**
 * Record what the link's sign-in at the platform it started connected
 * (or connected again). Only the browser that started it; the link is
 * used once every platform it names is done. The server sends it once the
 * accounts were added.
 */
export class RecordLinkConnection extends Domain.Command(
  "RecordLinkConnection",
  {
    input: {
      linkId: ConnectLinkId,
      platform: SocialPlatform,
      browser: Schema.String,
      accountIds: Schema.NonEmptyArray(SocialAccountId),
    },
    events: [LinkProgressed, LinkCompleted],
    rejects: [LinkUnusable],
  },
  {
    description:
      "Records the accounts a connect link's sign-in connected, and uses the link up once every platform is done.",
  },
) {}

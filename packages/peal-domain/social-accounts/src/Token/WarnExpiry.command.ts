import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { Generation } from "./Generation.ts";

/**
 * The account's token cannot be renewed and runs out at `expiresAt`: the
 * workspace should connect it again before then. Recorded once per token
 * set, so a member is told once, not every day.
 */
export class ExpiryApproaching extends Domain.Event("ExpiryApproaching", {
  workspaceId: WorkspaceId,
  platform: Platform,
  expiresAt: Schema.DateTimeUtc,
}) {}

/**
 * The warning deadline of a token set that cannot be renewed, armed by
 * `TokenDeadlines` a week ahead of its expiry (half its lifetime for a
 * shorter one). Never refused; it records nothing for a set another
 * replaced, an account turned off, or one that already needs reconnecting.
 */
export class WarnExpiry extends Domain.Command(
  "WarnExpiry",
  {
    input: { accountId: SocialAccountId, generation: Generation },
    events: [ExpiryApproaching],
  },
  { description: "Warns that an account's token which cannot be renewed runs out soon." },
) {}

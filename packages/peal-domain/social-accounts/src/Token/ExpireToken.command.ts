import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { Generation } from "./Generation.ts";

/**
 * The account's token set `generation`, which could not be renewed, ran
 * out: it needs a member to connect it again. `disabled` as in
 * `TokenRejected`.
 */
export class TokenExpired extends Domain.Event("TokenExpired", {
  workspaceId: WorkspaceId,
  platform: Platform,
  generation: Generation,
  disabled: Schema.Boolean,
}) {}

/**
 * The expiry deadline of a token set that cannot be renewed, armed by
 * `TokenDeadlines` at its `expiresAt`. Never refused; it records nothing
 * for a set another replaced, or an account that already needs
 * reconnecting.
 */
export class ExpireToken extends Domain.Command(
  "ExpireToken",
  {
    input: { accountId: SocialAccountId, generation: Generation },
    events: [TokenExpired],
  },
  {
    description:
      "Marks an account whose token could not be renewed and ran out as needing a reconnect.",
  },
) {}

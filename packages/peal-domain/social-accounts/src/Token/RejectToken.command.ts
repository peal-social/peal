import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { Generation } from "./Generation.ts";

/**
 * Why a token stopped working, on the platform's own word only (a 5xx, a
 * 429 or the operator's unpaid bill never is one):
 *
 * - `tokenRefused`: a call's token was refused, renewed, and the renewed
 *   one refused again, or one that cannot be renewed was refused;
 * - `renewalRefused`: the platform refused the refresh token for good;
 * - `unreadable`: the `Tokens` store cannot decrypt the set (its key is
 *   gone);
 * - `deauthorized`: the platform told Peal its user took the app's access
 *   back.
 */
export const RejectionCause = Schema.Literals([
  "tokenRefused",
  "renewalRefused",
  "unreadable",
  "deauthorized",
]);
export type RejectionCause = typeof RejectionCause.Type;

/**
 * The account's token set `generation` stopped working: it needs a member
 * to connect it again. `disabled` says it is turned off, so the workspace
 * hears of it once it is turned back on rather than now.
 */
export class TokenRejected extends Domain.Event("TokenRejected", {
  workspaceId: WorkspaceId,
  platform: Platform,
  generation: Generation,
  cause: RejectionCause,
  disabled: Schema.Boolean,
}) {}

/**
 * Record that a token set stopped working. The account's gate sends it,
 * `Renewal` after a refused refresh, and the server for a platform's
 * deauthorization (with the request's `issuedAt`). Never refused; it
 * records nothing for a set another replaced, an account that already
 * needs reconnecting, or a deauthorization older than the account's last
 * sign-in.
 */
export class RejectToken extends Domain.Command(
  "RejectToken",
  {
    input: {
      accountId: SocialAccountId,
      generation: Generation,
      cause: RejectionCause,
      issuedAt: Schema.NullOr(Schema.DateTimeUtc),
    },
    events: [TokenRejected],
  },
  {
    description:
      "Records that an account's token stopped working, so a member must connect it again.",
  },
) {}

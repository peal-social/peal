import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Generation } from "./Token/Generation.ts";
import { TokenLifetime } from "./Token/TokenLifetime.ts";

/** The platform refused the refresh token for good: a member must connect the account again. */
export class RenewalRefused extends Domain.Rejection(
  "RenewalRefused",
  {},
  { description: "The platform refused to renew the token: the account must be connected again." },
) {}

/**
 * The platform did not answer (a timeout, a 5xx, a 429), or refused the
 * server's app until its operator pays: nothing was renewed, and the
 * account is not at fault. Try again later.
 */
export class PlatformUnavailable extends Domain.Rejection(
  "PlatformUnavailable",
  {},
  { description: "The platform did not answer; nothing was renewed." },
) {}

/**
 * A sign-in saved a newer set than the one asked to renew, in the last
 * minutes: the account records that set with its sign-in, so nothing is
 * renewed and nothing is to record.
 */
export class Superseded extends Domain.Rejection(
  "Superseded",
  { generation: Generation },
  { description: "A sign-in saved a newer token set; nothing was renewed." },
) {}

/**
 * Where accounts' tokens live, encrypted, out of every event: the store
 * and the platforms' renewal, behind one port the server implements (its
 * keyring, its table, the platforms' sign-in clients). The model only
 * records what happened to a token set, by its `generation`.
 *
 * Every set the store saves for an account takes the next generation, a
 * sign-in's (the server saves it before it sends `ConnectAccount` or
 * `ReconnectAccount`) and a renewal's alike.
 *
 * `renew` runs in the account's gate (see `Gate.ts`), so no two renewals
 * of one account, and no call with its token, overlap. It renews
 * `generation` and saves the answer in one call:
 *
 * - When the store already renewed `generation` (a second delivery, a
 *   renewal a call made meanwhile), it answers that newer set and asks the
 *   platform nothing.
 * - When a sign-in saved a newer set since, it renews nothing and fails
 *   with `Superseded`: the old set's grant may be gone, and a renewal of it
 *   must never replace what a member just signed in with. A sign-in's set
 *   the account never recorded (its command was refused, or never sent) is
 *   the server's to delete: the sign-in route deletes it when the command
 *   is refused, and the store ignores, then deletes, an unrecorded set
 *   older than a quarter of an hour (it reads `Access` for the generation
 *   in force).
 * - Otherwise it asks the platform with `generation`'s refresh token. From
 *   the platform's answer to the save, nothing interrupts it, and the save
 *   is retried: a rotating refresh token works once, so a new one lost
 *   between the two would cost the account.
 *
 * How a crash ends, at each point:
 *
 * - before the platform is asked: nothing happened; `Renewal` runs again
 *   (at least once) and asks again.
 * - after the platform answered, before the save: the save is
 *   uninterruptible and retried, so this only happens when the process
 *   dies. The platform rotated the refresh token and the new one is lost:
 *   the next renewal is refused, and the account asks to be reconnected
 *   (`TokenRejected`, `renewalRefused`). The old server had the same
 *   window and the same end.
 * - after the save, before `RecordRenewal` commits: the store holds the
 *   new set; `Renewal` runs again, `renew` answers the saved set without
 *   asking the platform, and the account records it. A call that needs the
 *   token meanwhile reads the newest set the store holds.
 * - after `RecordRenewal`: done; a second delivery records nothing.
 */
export class Tokens extends Domain.ExternalSystem(
  "Tokens",
  {
    /** Renew token set `generation` and save the answer as a newer set, or say why not. */
    renew: {
      args: { accountId: SocialAccountId, generation: Generation },
      success: {
        generation: Generation,
        lifetime: TokenLifetime,
        scopes: Schema.Array(Schema.String),
      },
      error: [RenewalRefused, PlatformUnavailable, Superseded],
    },
    /**
     * Hand every token set of an account that moved to the account it
     * became: each set encrypted again for the new id (the id is bound to
     * the ciphertext), with the same generation and the platform user the
     * grant rests on, then the old id's deleted. The platform is asked
     * nothing. Handing them again does nothing. Until it is done, the gate
     * finds no set for the new account and answers its calls as the
     * platform unavailable, never as a refused token.
     */
    rebind: {
      args: { from: SocialAccountId, to: SocialAccountId },
      success: {},
    },
    /**
     * Delete every token set of an account that left: first, best effort
     * and bounded in time, revoke the grant at the platform where it allows
     * it and no other account anywhere uses the same platform account, and
     * end the platform's subscriptions made with it. Deleting what is gone
     * does nothing.
     */
    discard: {
      args: { accountId: SocialAccountId },
      success: {},
    },
  },
  { description: "The encrypted store of accounts' tokens, and their renewal at the platforms." },
) {}

import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";

/** The command id the server sends `StartWelcome` with, so an account told twice is welcomed once. */
export const startWelcomeCommandId = (userId: string) => `welcome:${userId}`;

/** A new account is to be welcomed, once its address is confirmed. */
export class WelcomeStarted extends Domain.Event("WelcomeStarted", {}) {}

/**
 * Welcome a new account: one email, signed by a person, sent at the first
 * check that finds its address confirmed. The server sends it when the
 * account system makes an account, whatever the way of signing up, with
 * the command id `welcome:<userId>`. Never refused; a second one records
 * nothing.
 */
export class StartWelcome extends Domain.Command(
  "StartWelcome",
  { input: { userId: UserId }, events: [WelcomeStarted] },
  {
    description:
      "Welcomes a new account once its address is confirmed: one email, checked on a fixed schedule.",
  },
) {}

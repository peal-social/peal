import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Input } from "alchemy/Input";
import * as Effect from "effect/Effect";
import type { AccountSecrets, AccountSettings } from "./Settings.ts";

/**
 * Email Routing: each address of `forwardedLocals` on the domain forwards to
 * the owner's mailbox. The owner's address is a secret of the stack.
 */
export const emailRouting = (
  settings: AccountSettings,
  secrets: AccountSecrets,
  zoneId: Input<string>,
) =>
  Effect.forEach(
    settings.forwardedLocals,
    (local) =>
      Cloudflare.Email.Rule(`Forward-${local}`, {
        zone: { zoneId },
        name: local,
        enabled: true,
        matchers: [
          {
            type: "literal",
            field: "to",
            value: `${local}@${settings.domain}`,
          },
        ],
        actions: [{ type: "forward", value: [secrets.ownerEmail] }],
      }),
    { discard: true },
  );

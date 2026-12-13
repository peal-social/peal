import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type { ForwardingDisposition } from "peal-stacks-providers/GoogleWorkspace/GmailForwarding";
import { domains } from "peal-stacks-topology";

export interface AliasCategory {
  /** Local part of the `@<domain>` address (e.g. `privacy`). */
  readonly local: string;
  /** Sublabel under `labelPrefix` (e.g. `Privacy` → `Peal/Privacy`). */
  readonly category: string;
  /**
   * True when Google Workspace should not create a `UserAlias` on the primary
   * user — for Google-reserved addresses (`abuse`, `postmaster`) or standalone
   * Cloud Identity Free users (`maxime`) routed into the primary mailbox via
   * Gmail Routing: only the Gmail label and filter are managed.
   */
  readonly reserved?: boolean;
}

/**
 * Public configuration of Peal's Google Workspace mailbox: the primary user,
 * its aliases, forwarding disposition, and Gmail label/filter categories.
 */
export interface WorkspaceSettings {
  readonly domain: string;
  /** Primary Workspace user local part (e.g. `hello` → `hello@peal.social`). */
  readonly primaryLocal: string;
  /** Sublabel name for mail sent directly to the primary user. */
  readonly primaryCategory: string;
  /** Parent Gmail label for all Peal mail. */
  readonly labelPrefix: string;
  /** Aliases attached to the primary user, with their Gmail filter category. */
  readonly aliases: ReadonlyArray<AliasCategory>;
  /** What Workspace Gmail does with the copy after forwarding to the owner. */
  readonly forwardingDisposition: ForwardingDisposition;
}

export const workspaceSettings: WorkspaceSettings = {
  domain: domains.main,
  primaryLocal: "hello",
  primaryCategory: "Hello",
  labelPrefix: "Peal",
  aliases: [
    { local: "abuse", category: "Abuse", reserved: true },
    { local: "billing", category: "Billing" },
    { local: "developers", category: "Developers" },
    { local: "maxime", category: "Maxime", reserved: true },
    { local: "notifications", category: "Notifications" },
    { local: "privacy", category: "Privacy" },
    { local: "review", category: "Review" },
    { local: "sandbox", category: "Sandbox" },
    { local: "security", category: "Security" },
    { local: "support", category: "Support" },
  ],
  forwardingDisposition: "leaveInInbox",
};

export interface WorkspaceSecrets {
  /** Owner's centralized personal mailbox to forward incoming Workspace mail to. */
  readonly ownerEmail: string;
}

export const readWorkspaceSecrets = Effect.gen(function* () {
  const ownerEmail = yield* Config.NonEmptyString("PEAL_OWNER_EMAIL");

  return { ownerEmail } satisfies WorkspaceSecrets;
});

import * as Gmail from "@distilled.cloud/gcp/gmail_v1";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

export type ForwardingDisposition = "leaveInInbox" | "archive" | "trash" | "markRead";

export interface GmailForwardingProps {
  /**
   * The mailbox to forward from (e.g. `maxime@peal.social` or `"me"`).
   * Changing it replaces the resource.
   */
  readonly userId: string;
  /** Destination address that receives forwarded mail. */
  readonly forwardingEmail: string;
  /** Whether auto-forwarding is enabled. Defaults to `true`. */
  readonly enabled?: boolean;
  /** What Gmail does with the original copy after forwarding. Defaults to `"leaveInInbox"`. */
  readonly disposition?: ForwardingDisposition;
}

export interface GmailForwardingAttributes {
  readonly userId: string;
  readonly forwardingEmail: string;
  /** `"accepted"` once the destination confirmed the link, or `"pending"`. */
  readonly verificationStatus: string;
  readonly enabled: boolean;
  readonly disposition: string;
}

/**
 * Gmail auto-forwarding for a mailbox, through `@distilled.cloud/gcp/gmail_v1`
 * (`createUsersSettingsForwardingAddresses`, `getUsersSettingsForwardingAddresses`,
 * `deleteUsersSettingsForwardingAddresses`, `getAutoForwardingUsersSettings`,
 * `updateAutoForwardingUsersSettings`).
 *
 * When forwarding to an external address (such as a consumer `@gmail.com`),
 * Gmail creates the forwarding address in `"pending"` status and sends a
 * confirmation email. Reconcile does not fail or block waiting for that click:
 * it leaves `enabled: false` until the address becomes `"accepted"`, and the
 * next deploy enables auto-forwarding automatically.
 */
export type GmailForwarding = Resource<
  "GoogleWorkspace.GmailForwarding",
  GmailForwardingProps,
  GmailForwardingAttributes,
  never,
  Providers
>;
export const GmailForwarding = Resource<GmailForwarding>("GoogleWorkspace.GmailForwarding");

const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const getForwardingAddress = (userId: string, forwardingEmail: string) =>
  Gmail.getUsersSettingsForwardingAddresses({ userId, forwardingEmail }).pipe(
    Effect.catchTag("NotFound", () => Effect.undefined),
  );

export const GmailForwardingProvider = () =>
  Provider.succeed(GmailForwarding, {
    stables: ["userId", "forwardingEmail"],

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news)) return undefined;
      if (output === undefined) return undefined;
      if (
        !sameEmail(news.userId, output.userId) ||
        !sameEmail(news.forwardingEmail, output.forwardingEmail)
      ) {
        return { action: "replace", deleteFirst: true } as const;
      }
      const desiredEnabled = news.enabled ?? true;
      const desiredDisposition = news.disposition ?? "leaveInInbox";
      if (
        output.verificationStatus === "accepted" &&
        (output.enabled !== desiredEnabled || output.disposition !== desiredDisposition)
      ) {
        return { action: "update" } as const;
      }
      if (output.verificationStatus !== "accepted" && desiredEnabled && !output.enabled) {
        return { action: "update" } as const;
      }
      return { action: "noop" } as const;
    }),

    read: Effect.fn(function* ({ olds, output }) {
      const userId = output?.userId ?? olds.userId;
      const forwardingEmail = output?.forwardingEmail ?? olds.forwardingEmail;
      const address = yield* getForwardingAddress(userId, forwardingEmail);
      if (address === undefined) return undefined;
      const auto = yield* Gmail.getAutoForwardingUsersSettings({ userId });

      const activeForThisAddress =
        (auto.enabled ?? false) &&
        auto.emailAddress !== undefined &&
        sameEmail(auto.emailAddress, forwardingEmail);
      return {
        userId,
        forwardingEmail: address.forwardingEmail ?? forwardingEmail,
        verificationStatus: address.verificationStatus ?? "pending",
        enabled: activeForThisAddress,
        disposition: auto.disposition ?? "leaveInInbox",
      };
    }),

    reconcile: Effect.fn(function* ({ news }) {
      const desiredEnabled = news.enabled ?? true;
      const desiredDisposition = news.disposition ?? "leaveInInbox";

      const existing = yield* getForwardingAddress(news.userId, news.forwardingEmail);
      const address =
        existing ??
        (yield* Gmail.createUsersSettingsForwardingAddresses({
          userId: news.userId,
          forwardingEmail: news.forwardingEmail,
        }));

      const verificationStatus = address.verificationStatus ?? "pending";
      const current = yield* Gmail.getAutoForwardingUsersSettings({ userId: news.userId });

      if (verificationStatus === "accepted") {
        const alreadySynced =
          (current.enabled ?? false) === desiredEnabled &&
          (!desiredEnabled ||
            (current.emailAddress !== undefined &&
              sameEmail(current.emailAddress, news.forwardingEmail) &&
              current.disposition === desiredDisposition));
        const updated = alreadySynced
          ? current
          : yield* Gmail.updateAutoForwardingUsersSettings({
              userId: news.userId,
              enabled: desiredEnabled,
              ...(desiredEnabled
                ? { emailAddress: news.forwardingEmail, disposition: desiredDisposition }
                : {}),
            });
        return {
          userId: news.userId,
          forwardingEmail: address.forwardingEmail ?? news.forwardingEmail,
          verificationStatus,
          enabled: updated.enabled ?? false,
          disposition: updated.disposition ?? desiredDisposition,
        };
      }

      return {
        userId: news.userId,
        forwardingEmail: address.forwardingEmail ?? news.forwardingEmail,
        verificationStatus,
        enabled: false,
        disposition: current.disposition ?? desiredDisposition,
      };
    }),

    delete: Effect.fn(function* ({ output }) {
      const current = yield* Gmail.getAutoForwardingUsersSettings({ userId: output.userId }).pipe(
        Effect.catchTag("NotFound", () => Effect.undefined),
      );
      if (
        current?.enabled &&
        current.emailAddress !== undefined &&
        sameEmail(current.emailAddress, output.forwardingEmail)
      ) {
        yield* Gmail.updateAutoForwardingUsersSettings({
          userId: output.userId,
          enabled: false,
        });
      }
      yield* Gmail.deleteUsersSettingsForwardingAddresses({
        userId: output.userId,
        forwardingEmail: output.forwardingEmail,
      }).pipe(Effect.catchTag("NotFound", () => Effect.void));
    }),
  });

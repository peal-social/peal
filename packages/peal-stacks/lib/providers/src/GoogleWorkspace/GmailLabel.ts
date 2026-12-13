import * as Gmail from "@distilled.cloud/gcp/gmail_v1";
import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

export interface GmailLabelProps {
  /** Mailbox email or `"me"`. Changing it replaces the label. */
  readonly userId: string;
  /** Display name (use `/` for nested labels, e.g. `Peal/Privacy`). */
  readonly name: string;
  readonly labelListVisibility?: "labelShow" | "labelShowIfUnread" | "labelHide";
  readonly messageListVisibility?: "show" | "hide";
}

export interface GmailLabelAttributes {
  readonly labelId: string;
  readonly userId: string;
  readonly name: string;
  readonly labelListVisibility: string | undefined;
  readonly messageListVisibility: string | undefined;
}

/**
 * A Gmail user label, through `@distilled.cloud/gcp/gmail_v1`
 * (`createUsersLabels`, `getUsersLabels`, `listUsersLabels`,
 * `patchUsersLabels`, `deleteUsersLabels`).
 */
export type GmailLabel = Resource<
  "GoogleWorkspace.GmailLabel",
  GmailLabelProps,
  GmailLabelAttributes,
  never,
  Providers
>;
export const GmailLabel = Resource<GmailLabel>("GoogleWorkspace.GmailLabel");

const toAttributes = (userId: string, label: Gmail.Label): GmailLabelAttributes => ({
  labelId: label.id ?? "",
  userId,
  name: label.name ?? "",
  labelListVisibility: label.labelListVisibility,
  messageListVisibility: label.messageListVisibility,
});

const findByName = (userId: string, name: string) =>
  Gmail.listUsersLabels({ userId }).pipe(
    Effect.map((response) => (response.labels ?? []).find((label) => label.name === name)),
  );

export const GmailLabelProvider = () =>
  Provider.succeed(GmailLabel, {
    stables: ["labelId", "userId"],

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news)) return undefined;
      if (output === undefined) return undefined;
      if (news.userId.toLowerCase() !== output.userId.toLowerCase()) {
        return { action: "replace", deleteFirst: true } as const;
      }
      if (
        news.name !== output.name ||
        (news.labelListVisibility !== undefined &&
          news.labelListVisibility !== output.labelListVisibility) ||
        (news.messageListVisibility !== undefined &&
          news.messageListVisibility !== output.messageListVisibility)
      ) {
        return { action: "update" } as const;
      }
      return { action: "noop" } as const;
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (output !== undefined) {
        return yield* Gmail.getUsersLabels({ userId: output.userId, id: output.labelId }).pipe(
          Effect.map((label) => toAttributes(output.userId, label)),
          Effect.catchTag("NotFound", () => Effect.undefined),
        );
      }
      const found = yield* findByName(olds.userId, olds.name);

      if (found?.id === undefined) return undefined;
      return Unowned(toAttributes(olds.userId, found));
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      const byId =
        output === undefined
          ? undefined
          : yield* Gmail.getUsersLabels({ userId: news.userId, id: output.labelId }).pipe(
              Effect.catchTag("NotFound", () => Effect.undefined),
            );
      const existing = byId ?? (yield* findByName(news.userId, news.name));

      if (existing?.id === undefined) {
        const created = yield* Gmail.createUsersLabels({
          userId: news.userId,
          name: news.name,
          ...(news.labelListVisibility === undefined
            ? {}
            : { labelListVisibility: news.labelListVisibility }),
          ...(news.messageListVisibility === undefined
            ? {}
            : { messageListVisibility: news.messageListVisibility }),
        });
        return toAttributes(news.userId, created);
      }

      const drifted =
        existing.name !== news.name ||
        (news.labelListVisibility !== undefined &&
          existing.labelListVisibility !== news.labelListVisibility) ||
        (news.messageListVisibility !== undefined &&
          existing.messageListVisibility !== news.messageListVisibility);

      const synced = drifted
        ? yield* Gmail.patchUsersLabels({
            userId: news.userId,
            id: existing.id,
            name: news.name,
            ...(news.labelListVisibility === undefined
              ? {}
              : { labelListVisibility: news.labelListVisibility }),
            ...(news.messageListVisibility === undefined
              ? {}
              : { messageListVisibility: news.messageListVisibility }),
          })
        : existing;

      return toAttributes(news.userId, synced);
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* Gmail.deleteUsersLabels({ userId: output.userId, id: output.labelId }).pipe(
        Effect.catchTag("NotFound", () => Effect.void),
      );
    }),
  });

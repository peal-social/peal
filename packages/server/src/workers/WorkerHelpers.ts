import type { PealEmail } from "@peal/emails";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";

/**
 * Escapes `%`, `_`, and `\` for PostgreSQL `LIKE ... ESCAPE '\\'` queries.
 */
export const escapeLikePattern = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

/**
 * Emails every owner of `workspaceId` via `Mailer` when `Mailer` is available in context.
 */
export const notifyWorkspaceOwners = (input: {
  readonly buildEmail: (appBaseUrl: string) => PealEmail;
  readonly idempotencyKeyFor: (recipient: string) => string;
  readonly workspaceId: string;
}): Effect.Effect<void, never, OperationalStore> =>
  Effect.gen(function* () {
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    if (Option.isNone(maybeMailer)) {
      return;
    }

    const store = yield* OperationalStore;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const appBaseUrl = Option.isSome(maybeConfig)
      ? maybeConfig.value.appUrl.replace(/\/+$/u, "")
      : "http://127.0.0.1:4173";
    const email = input.buildEmail(appBaseUrl);
    const owners = yield* store
      .listOwnerEmails(input.workspaceId)
      .pipe(Effect.orElseSucceed(() => [] as readonly string[]));

    for (const to of owners) {
      yield* maybeMailer.value
        .send({
          email,
          idempotencyKey: input.idempotencyKeyFor(to),
          to,
        })
        .pipe(Effect.ignore);
    }
  });

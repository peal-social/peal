import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { MailAllowance, OperationalStoreShape } from "../db/OperationalStore.ts";
import { sha256Hex } from "../db/OperationalStore.ts";

/** Mail one free workspace, or one person across free workspaces, can trigger in a UTC day. */
export const freeDailyMailLimit = 20;

/** The same limit on paid plans and self-hosted servers. */
export const paidDailyMailLimit = 200;

/** Mail of one sort that one address can receive in a UTC day, whoever triggers it. */
export const recipientDailyMailLimit = 10;

const takeAllowances = (
  store: OperationalStoreShape,
  counters: ReadonlyArray<{ readonly limit: number; readonly name: string; readonly of: string }>,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const allowances: readonly MailAllowance[] = yield* Effect.forEach(
      counters,
      ({ limit, name, of }) =>
        Effect.map(sha256Hex(of), (hash) => ({ key: `${name}:${hash}`, limit })),
      { concurrency: "unbounded" },
    );
    const nowMs = yield* Clock.currentTimeMillis;

    return yield* store.takeMailAllowance(allowances, nowMs).pipe(
      // Without a working counter there is no limit, so nothing is sent.
      Effect.catch((err) =>
        Effect.as(
          Effect.logError("Could not check the daily mail allowance").pipe(
            Effect.annotateLogs({ reason: err.reason }),
          ),
          false,
        ),
      ),
    );
  });

/**
 * Takes one place for a mail a workspace member sends to an address they chose, in the daily
 * allowance of the person, the workspace and the recipient. Allowances live in the operational
 * store, so they hold across restarts and server instances. Send the mail only when it is `true`.
 */
export const takeUserMail = (input: {
  readonly billingEnabled: boolean;
  readonly store: OperationalStoreShape;
  readonly to: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const billing = yield* input.store
      .getWorkspaceBilling(input.workspaceId)
      .pipe(Effect.orElseSucceed(() => null));
    const isFree =
      (billing?.billingEnabled ?? input.billingEnabled) && (billing?.tier ?? "free") === "free";
    const limit = isFree ? freeDailyMailLimit : paidDailyMailLimit;
    const allowed = yield* takeAllowances(input.store, [
      { limit, name: isFree ? "share-user-free" : "share-user", of: input.userId },
      { limit, name: "share-workspace", of: input.workspaceId },
      { limit: recipientDailyMailLimit, name: "share-recipient", of: input.to.toLowerCase() },
    ]);

    if (!allowed) {
      yield* Effect.logWarning("Mail not sent: a daily allowance is used up").pipe(
        Effect.annotateLogs({ workspaceId: input.workspaceId }),
      );
    }

    return allowed;
  });

/**
 * Takes one of the verification mails an address can receive: one an hour, and nine more a day.
 *
 * Anyone can ask for this mail with someone else's address, so a daily limit alone would let them
 * keep the owner out for the rest of the day. A link works for at least an hour. When the mail of
 * this hour is taken, the link in it still works, and it does until the next one can be sent.
 */
export const takeVerificationMail = (
  store: OperationalStoreShape,
  to: string,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const hour = Math.floor((yield* Clock.currentTimeMillis) / 3_600_000);
    const of = to.toLowerCase();

    return (
      (yield* takeAllowances(store, [{ limit: 1, name: `verify-hour-${String(hour)}`, of }])) ||
      (yield* takeAllowances(store, [
        { limit: recipientDailyMailLimit - 1, name: "verify-recipient", of },
      ]))
    );
  });

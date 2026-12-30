import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { mailAllowanceKey } from "../db/MailAllowanceKeys.ts";
import type {
  MailAllowance,
  OperationalStoreError,
  OperationalStoreShape,
} from "../db/OperationalStore.ts";

/**
 * Mail of one sort that one free workspace, or one person across free workspaces, can trigger in a
 * UTC day.
 */
export const freeDailyMailLimit = 20;

/** The same limit on paid plans and self-hosted servers. */
export const paidDailyMailLimit = 200;

/** Mail of one sort that one address can receive in a UTC day, whoever triggers it. */
export const recipientDailyMailLimit = 10;

const takeAllowances = (
  store: OperationalStoreShape,
  counters: ReadonlyArray<{ readonly limit: number; readonly name: string; readonly of: string }>,
): Effect.Effect<boolean, OperationalStoreError> =>
  Effect.gen(function* () {
    const allowances: readonly MailAllowance[] = yield* Effect.forEach(
      counters,
      ({ limit, name, of }) =>
        Effect.map(mailAllowanceKey({ name, subject: of }), (key) => ({ key, limit })),
      { concurrency: "unbounded" },
    );
    const nowMs = yield* Clock.currentTimeMillis;

    return yield* store.takeMailAllowance(allowances, nowMs);
  });

/** Without a working counter there is no limit, so nothing is sent. */
const refuseWithoutCounter = (
  taken: Effect.Effect<boolean, OperationalStoreError>,
): Effect.Effect<boolean> =>
  Effect.catch(taken, (error) =>
    Effect.as(
      Effect.logError("Could not check the daily mail allowance").pipe(
        Effect.annotateLogs({ reason: error.reason }),
      ),
      false,
    ),
  );

/**
 * Sends one mail once a day, however often the request for it arrives, so a double click takes one
 * place in the allowances. `send` answers whether the mail went out. One that didn't can be asked for
 * again. When the counter can't be read the mail is sent: Resend knows its key too.
 */
export const sendMailOnce = <E, R>(
  store: OperationalStoreShape,
  mailKey: string,
  send: Effect.Effect<boolean, E, R>,
): Effect.Effect<void, E, R> =>
  Effect.gen(function* () {
    const allowance = {
      key: yield* mailAllowanceKey({ name: "mail", subject: mailKey }),
      limit: 1,
    };
    const nowMs = yield* Clock.currentTimeMillis;
    const isFirst = yield* store
      .takeMailAllowance([allowance], nowMs)
      .pipe(Effect.orElseSucceed(() => true));
    if (!isFirst) {
      return;
    }

    yield* send.pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit) && exit.value
          ? Effect.void
          : store.resetMailAllowance(allowance.key, nowMs).pipe(Effect.ignore),
      ),
    );
  });

interface WorkspaceMail {
  readonly billingEnabled: boolean;
  readonly store: OperationalStoreShape;
  readonly to: string;
  readonly workspaceId: string;
}

/** The daily limit of a workspace, and the ending that keeps free and paid counters apart. */
const workspacePlanLimit = (
  input: WorkspaceMail,
): Effect.Effect<{ readonly limit: number; readonly suffix: string }> =>
  input.store.getWorkspaceBilling(input.workspaceId).pipe(
    Effect.orElseSucceed(() => null),
    Effect.map((billing) =>
      (billing?.billingEnabled ?? input.billingEnabled) && (billing?.tier ?? "free") === "free"
        ? { limit: freeDailyMailLimit, suffix: "-free" }
        : { limit: paidDailyMailLimit, suffix: "" },
    ),
  );

const warnWhenSpent = (workspaceId: string) => (allowed: boolean) =>
  allowed
    ? Effect.void
    : Effect.logWarning("Mail not sent: a daily allowance is used up").pipe(
        Effect.annotateLogs({ workspaceId }),
      );

/**
 * Takes one place for a mail a workspace member sends to an address they chose, in the daily
 * allowance of the person, the workspace and the recipient. Allowances live in the operational
 * store, so they hold across restarts and server instances. Send the mail only when it is `true`.
 */
export const takeUserMail = (
  input: WorkspaceMail & { readonly userId: string },
): Effect.Effect<boolean> =>
  workspacePlanLimit(input).pipe(
    Effect.flatMap(({ limit, suffix }) =>
      refuseWithoutCounter(
        takeAllowances(input.store, [
          { limit, name: `share-user${suffix}`, of: input.userId },
          { limit, name: "share-workspace", of: input.workspaceId },
          { limit: recipientDailyMailLimit, name: "share-recipient", of: input.to.toLowerCase() },
        ]),
      ),
    ),
    Effect.tap(warnWhenSpent(input.workspaceId)),
  );

/** What a mail to the owners of a workspace is about. */
export type OwnerMailSort = "adApproval" | "connection" | "post" | "review";

/**
 * Takes one place for a mail about a workspace to one of its owners, in the daily allowance of the
 * workspace and of the owner. Members and API keys can cause this mail as often as they like, by
 * scheduling posts that fail for example.
 *
 * Each sort has its own allowance, so failing posts can't hide that an ad change waits for
 * approval. An owner's free and paid workspaces count apart, so a free one can't use up the mail of
 * a paid one. It fails when the counter can't be read, for the caller to try again or to report.
 */
export const takeOwnerMail = (
  input: WorkspaceMail & { readonly sort: OwnerMailSort },
): Effect.Effect<boolean, OperationalStoreError> =>
  workspacePlanLimit(input).pipe(
    Effect.flatMap(({ limit, suffix }) =>
      takeAllowances(input.store, [
        { limit, name: `${input.sort}-owner${suffix}`, of: input.to.toLowerCase() },
        { limit, name: `${input.sort}-workspace`, of: input.workspaceId },
      ]),
    ),
    Effect.tap(warnWhenSpent(input.workspaceId)),
  );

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
      (yield* refuseWithoutCounter(
        takeAllowances(store, [{ limit: 1, name: `verify-hour-${String(hour)}`, of }]),
      )) ||
      (yield* refuseWithoutCounter(
        takeAllowances(store, [
          { limit: recipientDailyMailLimit - 1, name: "verify-recipient", of },
        ]),
      ))
    );
  });

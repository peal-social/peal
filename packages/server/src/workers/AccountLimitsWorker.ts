import { PauseSocialAccount, PealApi, ResumeSocialAccount } from "@peal/domain";
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { planRateCard } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import { AuthService } from "../auth/AuthService.ts";
import { followAccountPause, workspaceAccountLimit } from "../billing/AccountLimit.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { AccountAllowanceRecord, EncryptedOAuthTokenRecord } from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { UNNAMED_WORKSPACE } from "../mail/UnnamedWorkspace.ts";
import { sendMailOnce, takeOwnerMail } from "../mail/UserMail.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import {
  catchAndWarnWorkerFailure,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
} from "./WorkerMetrics.ts";

const RECENT_ACTIVITY_MS = 30 * 24 * 60 * 60 * 1000;

export interface AccountLimitsSummary {
  readonly failed: number;
  readonly paused: number;
  readonly resumed: number;
}

const idleSummary: AccountLimitsSummary = { failed: 0, paused: 0, resumed: 0 };

interface PostActivity {
  readonly publishedAt?: DateTime.Utc | null | undefined;
  readonly scheduledAt: DateTime.Utc | null;
  readonly targets?: ReadonlyArray<{ readonly socialAccountId?: string | undefined }> | undefined;
}

/** Scheduled posts plus posts from the last 30 days, per account. */
export const countAccountActivity = (
  posts: Iterable<PostActivity>,
  nowMs: number,
): ReadonlyMap<string, number> => {
  const activity = new Map<string, number>();

  for (const post of posts) {
    const at = post.publishedAt ?? post.scheduledAt;
    if (at === null || DateTime.toEpochMillis(at) < nowMs - RECENT_ACTIVITY_MS) {
      continue;
    }

    for (const target of post.targets ?? []) {
      if (target.socialAccountId !== undefined) {
        activity.set(target.socialAccountId, (activity.get(target.socialAccountId) ?? 0) + 1);
      }
    }
  }

  return activity;
};

/** The accounts to pause: everything after the owner's choices and then the busiest accounts. */
export const accountsOverLimit = (
  accounts: readonly EncryptedOAuthTokenRecord[],
  limit: number,
  activity: ReadonlyMap<string, number>,
): readonly EncryptedOAuthTokenRecord[] =>
  accounts
    .toSorted(
      (left, right) =>
        Number(right.keepOnDowngrade === true) - Number(left.keepOnDowngrade === true) ||
        (activity.get(right.accountRefId) ?? 0) - (activity.get(left.accountRefId) ?? 0) ||
        left.accountRefId.localeCompare(right.accountRefId),
    )
    .slice(limit);

/**
 * Keeps every workspace on Peal Cloud within the accounts its plan covers.
 *
 * It compares the plan with the accounts each minute instead of reacting to a downgrade, so a
 * cancellation, a failed card, and a refund all end the same way. Accounts come back on their own only
 * when they all fit in the plan price: past that, an owner resumes them, because it may cost extra.
 */
export const runAccountLimitsOnce: Effect.Effect<
  AccountLimitsSummary,
  never,
  AuthService | typeof PealApi.Client.Identifier | OperationalStore
> = Effect.gen(function* () {
  const maybeConfig = yield* Effect.serviceOption(ServerConfig);
  if (Option.isNone(maybeConfig) || !maybeConfig.value.billingEnabled) {
    return idleSummary;
  }

  const store = yield* OperationalStore;
  const auth = yield* AuthService;
  const peal = yield* PealApi.Client;
  const maybeMailer = yield* Effect.serviceOption(Mailer);
  const nowMs = yield* Clock.currentTimeMillis;
  const appUrl = maybeConfig.value.appUrl.replace(/\/+$/u, "");

  const allowances = yield* store.listAccountAllowances.pipe(
    orElseWarnWorkerFailure({
      fallback: (): readonly AccountAllowanceRecord[] | null => null,
      message: "Failed to list workspaces for account limits",
      operation: "list_account_allowances",
      worker: "account-limits",
    }),
  );
  if (allowances === null) {
    return { ...idleSummary, failed: 1 };
  }

  const emailOwners = (input: {
    readonly accountLimit: number;
    readonly pausedAccountIds: readonly string[];
    readonly workspaceId: string;
    readonly workspaceName: string;
  }) =>
    Option.isNone(maybeMailer)
      ? Effect.void
      : store.listOwnerEmails(input.workspaceId).pipe(
          Effect.flatMap((owners) =>
            Effect.forEach(
              owners,
              (to) => {
                // Named by what was paused: two servers can both be at it while one replaces the other.
                const mailKey = compositeKey(
                  "accounts-paused",
                  input.workspaceId,
                  String(input.accountLimit),
                  ...input.pausedAccountIds.toSorted(),
                  to,
                );
                const sendToOwner = Effect.gen(function* () {
                  const allowed = yield* takeOwnerMail({
                    billingEnabled: true,
                    sort: "connection",
                    store,
                    to,
                    workspaceId: input.workspaceId,
                  });
                  if (!allowed) {
                    return false;
                  }

                  yield* maybeMailer.value.send({
                    email: {
                      accountLimit: input.accountLimit,
                      connectionsUrl: `${appUrl}/${encodeURIComponent(input.workspaceId)}/settings/connections`,
                      kind: "accountsPaused",
                      pausedCount: input.pausedAccountIds.length,
                      workspaceName: input.workspaceName,
                    },
                    // Resend takes keys of 256 characters at most.
                    idempotencyKey: `accounts-paused:${yield* sha256Hex(mailKey)}`,
                    to,
                  });

                  return true;
                });

                return sendMailOnce(store, mailKey, sendToOwner);
              },
              { concurrency: 4, discard: true },
            ),
          ),
          catchAndWarnWorkerFailure({
            message: "Failed to email owners about paused accounts",
            operation: "send_accounts_paused_email",
            worker: "account-limits",
            workspaceId: input.workspaceId,
          }),
        );

  /**
   * Records the change where people see it, then where publishing reads it. If the second write fails,
   * the next cycle does both again, and the first one is a no-op by then. An owner can resume an
   * account meanwhile, so the second write never replaces a later change.
   */
  const setPaused = <E extends { readonly _tag: string }, R>(
    tokens: readonly EncryptedOAuthTokenRecord[],
    paused: boolean,
    record: (token: EncryptedOAuthTokenRecord) => Effect.Effect<{ readonly version: number }, E, R>,
  ) =>
    Effect.forEach(
      tokens,
      (token) =>
        record(token).pipe(
          // The account was disconnected in the meantime, so there is nothing left to show.
          Effect.catchIf(
            (error) =>
              error._tag === "ConnectionDisconnected" || error._tag === "ConnectionNotFound",
            () => Effect.succeed(null),
          ),
          Effect.flatMap((recorded) =>
            recorded === null
              ? store.setTokenPaused({
                  workspaceId: token.workspaceId,
                  accountRefId: token.accountRefId,
                  paused,
                })
              : followAccountPause(store, {
                  paused,
                  socialAccountId: token.accountRefId,
                  version: recorded.version,
                  workspaceId: token.workspaceId,
                }),
          ),
        ),
      { concurrency: 8, discard: true },
    );

  const pauseExtras = (workspaceId: WorkspaceId, limit: number, headers: Headers.Headers) =>
    Effect.gen(function* () {
      const [tokens, posts, members] = yield* Effect.all(
        [
          store.listWorkspaceTokens(workspaceId, "social"),
          peal.WorkspacePosts.get(workspaceId, { headers }),
          peal.WorkspaceMembers.get(workspaceId, { headers }),
        ],
        { concurrency: 3 },
      );
      const extras = accountsOverLimit(
        tokens.filter((token) => token.paused !== true),
        limit,
        countAccountActivity(Object.values(posts?.posts ?? {}), nowMs),
      );

      yield* setPaused(extras, true, (token) =>
        peal.PauseSocialAccount(
          new PauseSocialAccount({
            socialAccountId: SocialAccountId.make(token.accountRefId),
            workspaceId,
          }),
          { headers },
        ),
      );
      yield* store.setKeptAccounts(workspaceId, []);
      yield* emailOwners({
        accountLimit: limit,
        pausedAccountIds: extras.map(({ accountRefId }) => accountRefId),
        workspaceId,
        workspaceName: members?.name ?? UNNAMED_WORKSPACE,
      });

      return { failed: 0, paused: extras.length, resumed: 0 };
    });

  const resumeAll = (workspaceId: WorkspaceId, headers: Headers.Headers) =>
    Effect.gen(function* () {
      const tokens = yield* store.listWorkspaceTokens(workspaceId, "social");
      const paused = tokens.filter((token) => token.paused === true);

      yield* setPaused(paused, false, (token) =>
        peal.ResumeSocialAccount(
          new ResumeSocialAccount({
            socialAccountId: SocialAccountId.make(token.accountRefId),
            workspaceId,
          }),
          { headers },
        ),
      );

      return { failed: 0, paused: 0, resumed: paused.length };
    });

  const outcomes = yield* Effect.forEach(
    allowances,
    (allowance) =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make(allowance.workspaceId);
        const limit = workspaceAccountLimit({ billingEnabled: true, ...allowance }, true);
        const included = limit ?? planRateCard[allowance.tier].includedSocialAccounts;
        const headers = yield* auth.internalSystemHeaders("account-limits");

        if (limit !== null && allowance.activeAccounts > limit) {
          return yield* pauseExtras(workspaceId, limit, headers);
        }

        const allFit =
          included === null || allowance.activeAccounts + allowance.pausedAccounts <= included;

        return allowance.pausedAccounts > 0 && allFit
          ? yield* resumeAll(workspaceId, headers)
          : idleSummary;
      }).pipe(
        orElseWarnWorkerFailure({
          fallback: () => ({ ...idleSummary, failed: 1 }),
          message: "Failed to apply the plan's account limit",
          operation: "apply_account_limit",
          worker: "account-limits",
          workspaceId: allowance.workspaceId,
        }),
        isolateWorkerItemDefect({
          fallback: () => ({ ...idleSummary, failed: 1 }),
          message: "Account limit check crashed for one workspace",
          operation: "apply_account_limit_defect",
          worker: "account-limits",
          workspaceId: allowance.workspaceId,
        }),
      ),
    { concurrency: 4 },
  );

  return outcomes.reduce<AccountLimitsSummary>(
    (total, outcome) => ({
      failed: total.failed + outcome.failed,
      paused: total.paused + outcome.paused,
      resumed: total.resumed + outcome.resumed,
    }),
    idleSummary,
  );
});

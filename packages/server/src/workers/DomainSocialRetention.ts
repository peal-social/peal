import { ScrubDisconnectedSocialAccount, SocialAccount } from "@peal/domain";
import { SocialAccountId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { OperationalStore } from "../db/OperationalStore.ts";
import { listUnscrubbedDisconnectedSocialAccounts } from "../runtime/DomainObjectOwnership.ts";
import { isolateWorkerItemDefect, orElseWarnWorkerFailure } from "./WorkerMetrics.ts";

const SOCIAL_ACCOUNT_MARK_PREFIX = "SocialAccount/";
const SOCIAL_SCRUB_BATCH_LIMIT = 500;

const decodeSocialAccountIdOption = Schema.decodeOption(SocialAccountId);

export interface DomainSocialRetentionSummary {
  readonly disconnectedSocialAccountsScrubbed: number;
}

const EMPTY_SOCIAL_RETENTION_SUMMARY: DomainSocialRetentionSummary = {
  disconnectedSocialAccountsScrubbed: 0,
};

interface SocialScrubCandidate {
  readonly socialAccountId: string;
  readonly workspaceId: string;
}

const discoverDisconnectedSocialCandidates = (
  store: OperationalStore["Service"],
  maybeSql: Option.Option<SqlClient>,
): Effect.Effect<readonly SocialScrubCandidate[]> =>
  Option.isSome(maybeSql)
    ? listUnscrubbedDisconnectedSocialAccounts(maybeSql.value, SOCIAL_SCRUB_BATCH_LIMIT).pipe(
        orElseWarnWorkerFailure({
          fallback: () => [] as readonly SocialScrubCandidate[],
          message:
            "Failed to list unscrubbed disconnected SocialAccount objects from Postgres during retention",
          operation: "list_unscrubbed_disconnected_social_accounts",
          worker: "scheduled-job-prune",
        }),
      )
    : store.listSyncMarksByPrefix(SOCIAL_ACCOUNT_MARK_PREFIX).pipe(
        Effect.map((marks) =>
          marks.map((mark) => ({
            socialAccountId: mark.key.slice(SOCIAL_ACCOUNT_MARK_PREFIX.length),
            workspaceId: mark.workspaceId,
          })),
        ),
        orElseWarnWorkerFailure({
          fallback: () => [] as readonly SocialScrubCandidate[],
          message: "Failed to list SocialAccount sync marks during domain social retention",
          operation: "list_social_account_sync_marks",
          worker: "scheduled-job-prune",
        }),
      );

const scrubDisconnectedSocialAccount = (input: {
  readonly candidate: SocialScrubCandidate;
  readonly socialAccounts: (typeof SocialAccount)["Service"];
}): Effect.Effect<number> => {
  const decodedId = decodeSocialAccountIdOption(input.candidate.socialAccountId);

  return Option.match(decodedId, {
    onNone: () => Effect.succeed(0),
    onSome: (socialAccountId) =>
      Effect.gen(function* () {
        // Re-check live state immediately before rewriting so an active, expiring, needs-reconnect,
        // or paused account (including one reconnected after discovery) is never scrubbed.
        const state = yield* input.socialAccounts.get(socialAccountId);
        if (state._tag !== "Connected" || state.status !== "disconnected") {
          return 0;
        }

        const receipt = yield* input.socialAccounts.rewrite(
          socialAccountId,
          new ScrubDisconnectedSocialAccount(),
        );

        return receipt.changed > 0 ? 1 : 0;
      }).pipe(
        orElseWarnWorkerFailure({
          entityId: socialAccountId,
          fallback: () => 0,
          message: "Failed to scrub disconnected SocialAccount history in domain log",
          operation: "scrub_disconnected_social_account",
          worker: "scheduled-job-prune",
          workspaceId: input.candidate.workspaceId,
        }),
        isolateWorkerItemDefect({
          entityId: socialAccountId,
          fallback: () => 0,
          message:
            "Unexpected defect while scrubbing disconnected SocialAccount history in domain log",
          operation: "scrub_disconnected_social_account",
          worker: "scheduled-job-prune",
          workspaceId: input.candidate.workspaceId,
        }),
      ),
  });
};

/**
 * Hourly domain-log retention sweep for disconnected `SocialAccount` aggregates:
 * rewrites historical `SocialAccountConnected` events and drops intermediate lifecycle events
 * via `ScrubDisconnectedSocialAccount` so raw platform identifiers (`displayName`, `handle`,
 * `externalAccountId`) do not remain in `alchemy_domain_objects` (`Peal.SocialAccountAggregate/*`
 * or `Peal.WorkspaceConnectionsViewV1/*`), while keeping connected/paused accounts untouched.
 */
export const pruneDomainSocialDataOnce: Effect.Effect<
  DomainSocialRetentionSummary,
  never,
  OperationalStore
> = Effect.gen(function* () {
  const store = yield* OperationalStore;
  const maybeSocialAccounts = yield* Effect.serviceOption(SocialAccount);

  return yield* Option.match(maybeSocialAccounts, {
    onNone: () => Effect.succeed(EMPTY_SOCIAL_RETENTION_SUMMARY),
    onSome: (socialAccounts) =>
      Effect.gen(function* () {
        const maybeSql = yield* Effect.serviceOption(SqlClient);
        const candidates = yield* discoverDisconnectedSocialCandidates(store, maybeSql);

        const counts = yield* Effect.forEach(
          candidates,
          (candidate) => scrubDisconnectedSocialAccount({ candidate, socialAccounts }),
          { concurrency: 4 },
        );

        let disconnectedSocialAccountsScrubbed = 0;
        for (const count of counts) {
          disconnectedSocialAccountsScrubbed += count;
        }

        return { disconnectedSocialAccountsScrubbed };
      }),
  });
});

import { PealApi } from "@peal/domain";
import { AdAccountId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { AuthService } from "../auth/AuthService.ts";
import type { EncryptedOAuthTokenRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { CommittedDomain } from "../runtime/CommittedDomain.ts";
import { isolateWorkerItemDefect, orElseWarnWorkerFailure } from "./WorkerMetrics.ts";

/** Far longer than the moment between storing a login and connecting its account. */
export const HIDDEN_LOGIN_GRACE_MS = 10 * 60 * 1000;

export interface HiddenLoginSighting {
  readonly accessTokenCiphertext: string;
  readonly sinceMs: number;
}

const defaultSightings = new Map<string, HiddenLoginSighting>();

/** Logins seen without an account, by account ID. After a restart, the grace period starts again. */
export const HiddenLoginSightings = Context.Reference<Map<string, HiddenLoginSighting>>(
  "Peal/HiddenLogins/HiddenLoginSightings",
  { defaultValue: () => defaultSightings },
);

/**
 * Deletes logins whose account isn't connected. A server that stops while it connects or disconnects
 * an account can leave one: nobody sees it, but it takes a place in the plan and is billed.
 *
 * The workspace's own lists come first, because one read covers all its accounts. They can lag, so
 * the account itself has the last word.
 */
export const removeHiddenLoginsOnce: Effect.Effect<
  number,
  never,
  AuthService | CommittedDomain | OperationalStore | typeof PealApi.Client.Identifier
> = Effect.gen(function* () {
  const auth = yield* AuthService;
  const committed = yield* CommittedDomain;
  const peal = yield* PealApi.Client;
  const sightings = yield* HiddenLoginSightings;
  const store = yield* OperationalStore;
  const nowMs = yield* Clock.currentTimeMillis;
  const headers = yield* auth.internalSystemHeaders("hidden-logins");
  const seen = new Set<string>();

  const isHidden = (login: EncryptedOAuthTokenRecord) =>
    Effect.gen(function* () {
      const state =
        login.accountKind === "ad"
          ? yield* committed.adAccount(AdAccountId.make(login.accountRefId))
          : yield* committed.socialAccount(SocialAccountId.make(login.accountRefId));

      return state._tag === "Absent" || state.status === "disconnected";
    });

  const removeIfHidden = (login: EncryptedOAuthTokenRecord) =>
    Effect.gen(function* () {
      const { accessTokenCiphertext, accountRefId, workspaceId } = login;
      if (!(yield* isHidden(login))) {
        return 0;
      }

      const sighting = sightings.get(accountRefId);
      seen.add(accountRefId);
      if (sighting?.accessTokenCiphertext !== accessTokenCiphertext) {
        sightings.set(accountRefId, { accessTokenCiphertext, sinceMs: nowMs });

        return 0;
      }
      if (nowMs - sighting.sinceMs < HIDDEN_LOGIN_GRACE_MS) {
        return 0;
      }

      // Someone may be connecting the account right now, with a login of its own.
      yield* store.deleteEncryptedToken(workspaceId, accountRefId, accessTokenCiphertext);
      sightings.delete(accountRefId);

      return 1;
    }).pipe(
      orElseWarnWorkerFailure({
        entityId: login.accountRefId,
        fallback: () => 0,
        message: "Failed to remove a login without an account",
        operation: "remove_hidden_login",
        worker: "token-health",
        workspaceId: login.workspaceId,
      }),
      isolateWorkerItemDefect({
        entityId: login.accountRefId,
        fallback: () => 0,
        message: "Unexpected defect while checking whether a login has an account",
        operation: "remove_hidden_login",
        worker: "token-health",
        workspaceId: login.workspaceId,
      }),
    );

  const checkWorkspace = (rawWorkspaceId: string) =>
    Effect.gen(function* () {
      const workspaceId = WorkspaceId.make(rawWorkspaceId);
      const logins = yield* store.listWorkspaceTokens(workspaceId);
      const hasSocial = logins.some((login) => login.accountKind !== "ad");
      const hasAd = logins.some((login) => login.accountKind === "ad");
      const [social, ads] = yield* Effect.all(
        [
          hasSocial
            ? peal.WorkspaceConnections.get(workspaceId, { headers })
            : Effect.succeed(null),
          hasAd ? peal.WorkspaceAds.get(workspaceId, { headers }) : Effect.succeed(null),
        ],
        { concurrency: 2 },
      );
      const unlisted = logins.filter(({ accountKind, accountRefId }) =>
        accountKind === "ad"
          ? (ads?.accounts[accountRefId]?.status ?? "disconnected") === "disconnected"
          : social?.connections[accountRefId] === undefined,
      );
      const removed = yield* Effect.forEach(unlisted, removeIfHidden, { concurrency: 1 });

      return removed.reduce((total, count) => total + count, 0);
    }).pipe(
      orElseWarnWorkerFailure({
        fallback: () => 0,
        message: "Failed to look for logins without an account",
        operation: "find_hidden_logins",
        worker: "token-health",
        workspaceId: rawWorkspaceId,
      }),
      isolateWorkerItemDefect({
        entityId: rawWorkspaceId,
        fallback: () => 0,
        message: "Unexpected defect while looking for logins without an account",
        operation: "find_hidden_logins",
        worker: "token-health",
        workspaceId: rawWorkspaceId,
      }),
    );

  const workspaceIds = yield* store.listDistinctTokenWorkspaces.pipe(
    orElseWarnWorkerFailure({
      fallback: (): readonly string[] => [],
      message: "Failed to list workspaces with logins",
      operation: "find_hidden_logins",
      worker: "token-health",
    }),
  );
  const counts = yield* Effect.forEach(workspaceIds, checkWorkspace, { concurrency: 4 });
  const removed = counts.reduce((total, count) => total + count, 0);

  for (const accountRefId of sightings.keys()) {
    if (!seen.has(accountRefId)) {
      sightings.delete(accountRefId);
    }
  }
  if (removed > 0) {
    yield* Effect.logInfo(`Removed ${String(removed)} logins whose account isn't connected`);
  }

  return removed;
});

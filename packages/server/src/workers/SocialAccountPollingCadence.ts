import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { NativePostMetricRow } from "../adapters/social/SocialAdapter.ts";
import type { TokenVault } from "../auth/TokenVault.ts";
import type { SocialServerScope } from "../db/OperationalStore.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const QUIET_ACCOUNT_POLL_INTERVAL_MS = 2 * HOUR_MS;

interface SocialAccountPollingState {
  readonly lastPublishedAt?: number;
  readonly lastSyncedAt?: number;
  readonly newestPostAt?: number;
  readonly serverScope?: Exclude<SocialServerScope, "all">;
}

/**
 * Per-account organic polling cadence state, scoped per `TokenVault` runtime instance.
 * Single-process only: restarts and fresh runtimes start empty and sweep immediately.
 */
const socialAccountPollingByVault = new WeakMap<
  TokenVault["Service"],
  Map<string, SocialAccountPollingState>
>();

const socialAccountPollingKey = (workspaceId: string, accountRefId: string): string =>
  `${workspaceId}\0${accountRefId}`;

const getPollingStatesForVault = (
  vault: TokenVault["Service"],
): Map<string, SocialAccountPollingState> => {
  let states = socialAccountPollingByVault.get(vault);
  if (states === undefined) {
    states = new Map<string, SocialAccountPollingState>();
    socialAccountPollingByVault.set(vault, states);
  }

  return states;
};

const getSocialAccountPollingState = (
  vault: TokenVault["Service"],
  { workspaceId, accountRefId }: { readonly workspaceId: string; readonly accountRefId: string },
): SocialAccountPollingState | undefined =>
  socialAccountPollingByVault.get(vault)?.get(socialAccountPollingKey(workspaceId, accountRefId));

/**
 * Records that Peal published a post to this account without clearing `lastSyncedAt` or
 * `newestPostAt`, so an in-flight fetch finishing afterward cannot suppress the next 30m sweep.
 */
export const markSocialAccountPublished = (
  vault: TokenVault["Service"],
  {
    workspaceId,
    accountRefId,
    publishedAtMs,
  }: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly publishedAtMs: number;
  },
): void => {
  const states = getPollingStatesForVault(vault);
  const key = socialAccountPollingKey(workspaceId, accountRefId);
  const current = states.get(key);
  states.set(key, { ...current, lastPublishedAt: publishedAtMs });
};

/** Clears cached cadence state so resuming, re-opting in, or reconnecting sweeps immediately. */
export const forgetSocialAccountPollingState = (
  vault: TokenVault["Service"],
  { workspaceId, accountRefId }: { readonly workspaceId: string; readonly accountRefId: string },
): void => {
  socialAccountPollingByVault
    .get(vault)
    ?.delete(socialAccountPollingKey(workspaceId, accountRefId));
};

export const recordSocialAccountSyncSuccess = (
  vault: TokenVault["Service"],
  {
    workspaceId,
    accountRefId,
    lastSyncedAt,
    newestPostAt,
    serverScope,
  }: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly lastSyncedAt: number;
    readonly newestPostAt: number | undefined;
    readonly serverScope: Exclude<SocialServerScope, "all">;
  },
): void => {
  const states = getPollingStatesForVault(vault);
  const key = socialAccountPollingKey(workspaceId, accountRefId);
  const current = states.get(key);
  states.set(key, {
    ...(current?.lastPublishedAt !== undefined ? { lastPublishedAt: current.lastPublishedAt } : {}),
    lastSyncedAt,
    ...(newestPostAt !== undefined ? { newestPostAt } : {}),
    serverScope,
  });
};

export const pruneAbsentWorkspacePollingStates = (
  vault: TokenVault["Service"],
  workspaceId: string,
  presentCredentials: readonly { readonly accountRefId: string }[],
  serverScope: SocialServerScope = "all",
): void => {
  const states = socialAccountPollingByVault.get(vault);
  if (states === undefined) {
    return;
  }

  const prefix = `${workspaceId}\0`;
  const presentIds = new Set(presentCredentials.map((cred) => cred.accountRefId));
  for (const [key, state] of states.entries()) {
    if (
      key.startsWith(prefix) &&
      (serverScope === "all" || state.serverScope === serverScope) &&
      !presentIds.has(key.slice(prefix.length))
    ) {
      states.delete(key);
    }
  }
};

export const newestPostAtFromPosts = (
  posts: readonly NativePostMetricRow[],
): number | undefined => {
  let newest: number | undefined;
  for (const post of posts) {
    const parsed = DateTime.make(post.publishedAtIso);
    if (Option.isSome(parsed)) {
      const epochMs = DateTime.toEpochMillis(parsed.value);
      if (newest === undefined || epochMs > newest) {
        newest = epochMs;
      }
    }
  }

  return newest;
};

const isSocialAccountDueForScheduledSync = (
  state: SocialAccountPollingState | undefined,
  nowMs: number,
): boolean => {
  if (state === undefined || state.lastSyncedAt === undefined) {
    return true;
  }
  if (state.lastPublishedAt !== undefined && nowMs - state.lastPublishedAt < DAY_MS) {
    return true;
  }
  if (state.newestPostAt !== undefined && nowMs - state.newestPostAt < DAY_MS) {
    return true;
  }

  return nowMs - state.lastSyncedAt >= QUIET_ACCOUNT_POLL_INTERVAL_MS;
};

export const shouldSyncSocialAccountNow = (
  vault: TokenVault["Service"],
  {
    workspaceId,
    accountRefId,
    nowMs,
    respectPollingCadence,
  }: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly nowMs: number;
    readonly respectPollingCadence: boolean | undefined;
  },
): boolean =>
  respectPollingCadence !== true ||
  isSocialAccountDueForScheduledSync(
    getSocialAccountPollingState(vault, { workspaceId, accountRefId }),
    nowMs,
  );

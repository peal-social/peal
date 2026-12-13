import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { Gate as AdGate } from "peal-domain-ads/Placement/Gate";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { Platform as InboxPlatformSchema } from "peal-domain-inbox/Platform";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { ThreadIndex } from "peal-domain-inbox/Thread/ThreadIndex";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { AdStory } from "../Ads/NetworkAdapter.ts";
import { Reaching } from "../Ads/NetworkLive.ts";
import * as Hashes from "../Hashes.ts";
import { claimOf } from "../SocialAccounts/Connect.ts";

const isInboxPlatform = Schema.is(InboxPlatformSchema);

/**
 * Deterministic, URL-safe thread id for a post published outside Peal (or a
 * paid ad creative) on `(socialAccountId, platformPostId)`. Never contains `/`
 * so Bluesky AT-URIs and other slash-bearing platform ids remain safe in URLs.
 */
export const externalThreadId = (
  socialAccountId: SocialAccountId,
  platformPostId: string,
): Effect.Effect<ThreadId> =>
  Hashes.sha256Hex(`${socialAccountId}\u0000${platformPostId}`).pipe(
    Effect.map((hex) => ThreadId.make(`ext_${hex.slice(0, 24)}`)),
  );

/**
 * Attaches an external post or ad creative to `peal-domain/inbox` on demand and
 * triggers an immediate read so its comments are immediately available.
 * Reuses any existing Peal or external thread for `(socialAccountId, platformPostId)`.
 * Returns `null` when the social account does not belong to `workspaceId`, is not
 * connected, or its platform does not support comments.
 */
export const attachExternalThread = Effect.fn("Peal.Inbox.attachExternalThread")(function* (input: {
  readonly workspaceId: WorkspaceId;
  readonly socialAccountId: SocialAccountId;
  readonly platformPostId: string;
  readonly isAd?: boolean;
  readonly adId?: string | null;
  readonly isLive?: boolean;
  readonly waitForRead?: boolean;
}) {
  const socialAccounts = yield* SocialAccountsInternalApi.Client;
  const inbox = yield* InboxInternalApi.Client;
  const threadIndex = yield* ThreadIndex;

  const access = yield* socialAccounts.Access.get(input.socialAccountId, { atLeast: [] }).pipe(
    Effect.orDie,
  );
  if (
    access === null ||
    access._tag !== "Connected" ||
    access.workspaceId !== input.workspaceId ||
    !isInboxPlatform(access.platform)
  ) {
    return null;
  }

  // Reuse any existing thread (Peal-published or previously attached) for this platformPostId.
  const existingPage = yield* threadIndex.page(
    input.workspaceId,
    { socialAccountId: input.socialAccountId, platformPostId: input.platformPostId },
    { after: Option.none(), take: 1 },
  );
  const existing = existingPage.entries[0];
  if (existing !== undefined) {
    if (input.isAd === true && input.adId !== undefined && input.adId !== null && !existing.isAd) {
      yield* inbox
        .TagThreadAsAd(
          { threadId: existing.threadId, adId: input.adId },
          { commandId: `tag-ad:${existing.threadId}:${input.adId}`, consistency: "strong" },
        )
        .pipe(
          Effect.catchTag("CommandIdReused", () => Effect.void),
          Effect.orDie,
        );
    }
    return existing.threadId;
  }

  const now = yield* DateTime.now;
  const threadId = yield* externalThreadId(input.socialAccountId, input.platformPostId);
  const followed = yield* inbox
    .FollowThread(
      {
        threadId,
        workspaceId: input.workspaceId,
        socialAccountId: input.socialAccountId,
        postId: null,
        platformPostId: input.platformPostId,
        platform: access.platform,
        publishedAt: now,
        ...(input.isAd === undefined ? {} : { isAd: input.isAd }),
        ...(input.adId === undefined ? {} : { adId: input.adId }),
        ...(input.isLive === undefined ? {} : { isLive: input.isLive }),
      },
      { commandId: `attach:${threadId}`, consistency: "strong" },
    )
    .pipe(
      Effect.map(({ reply }) => reply.followed),
      Effect.catchTag("CommandIdReused", () => Effect.succeed(true)),
      Effect.orDie,
    );

  if (!followed) return null;

  yield* inbox
    .NudgeThread({ threadId }, { commandId: `attach-nudge:${threadId}`, consistency: "strong" })
    .pipe(
      Effect.catchTag("CommandIdReused", () => Effect.void),
      Effect.orDie,
    );
  if (input.waitForRead !== false) {
    // Wait briefly for the runner's `ThreadRefresh` policy to record the initial read
    // (`Schedule` advances `nextReadAt` past `afterNudge`, or clears it if the thread ended).
    const afterNudge = yield* DateTime.now;
    const afterNudgeMs = DateTime.toEpochMillis(afterNudge);
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const current = yield* threadIndex.get(threadId);
      if (
        Option.isSome(current) &&
        (current.value.nextReadAt === null ||
          DateTime.toEpochMillis(current.value.nextReadAt) > afterNudgeMs)
      ) {
        break;
      }
      yield* Effect.sleep(Duration.millis(25));
    }
  }

  return threadId;
});

/** Matches a Meta `AdStory` to a connected social account in `workspaceId`. */
const matchSocialAccountForAdStory = Effect.fn("Peal.Inbox.matchSocialAccountForAdStory")(
  function* (workspaceId: WorkspaceId, story: AdStory) {
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const holdings = yield* socialAccounts.Holdings.get(workspaceId, { atLeast: [] }).pipe(
      Effect.orDie,
    );
    const accountIds = holdings?.accounts ?? [];
    const expectedClaim =
      story.platformAccountId === null
        ? null
        : yield* claimOf(workspaceId, story.platform, story.platformAccountId);
    let fallback: SocialAccountId | null = null;
    for (const accountId of accountIds) {
      const access = yield* socialAccounts.Access.get(accountId, { atLeast: [] }).pipe(
        Effect.orDie,
      );
      if (
        access === null ||
        access._tag !== "Connected" ||
        access.disabled ||
        access.reconnectNeeded ||
        access.platform !== story.platform
      )
        continue;
      if (expectedClaim !== null && access.claim === expectedClaim) return accountId;
      if (fallback === null) fallback = accountId;
    }

    return fallback;
  },
);

/**
 * Discovers Meta ad stories from all connected Meta ad accounts in `workspaceId`
 * and attaches/tags their threads in `peal-domain/inbox` (`isAd: true`, `adId`).
 * Best-effort: an unreachable or token-rejected ad account is skipped without failing.
 */
export const syncMetaAdThreadsForWorkspace = Effect.fn("Peal.Inbox.syncMetaAdThreadsForWorkspace")(
  function* (workspaceId: WorkspaceId) {
    const adAccounts = yield* AccountIndex;
    const reaching = yield* Reaching;
    const adGate = yield* AdGate;
    const page = yield* adAccounts.page(workspaceId, { after: null, take: 50 });
    const metaAccounts = page.entries.filter(
      (account) => account.connected && account.networkAccountId.startsWith("meta:"),
    );
    let attached = 0;
    for (const account of metaAccounts) {
      const stories = yield* adGate
        .serial(
          account.networkAccountId,
          Effect.gen(function* () {
            const { adapter, reach } = yield* reaching.reach(
              account.networkAccountId,
              account.adAccountId,
            );
            if (adapter.adStories === undefined) return [] as ReadonlyArray<AdStory>;
            return yield* adapter.adStories(reach);
          }),
        )
        .pipe(Effect.orElseSucceed((): ReadonlyArray<AdStory> => []));
      for (const story of stories) {
        const socialAccountId = yield* matchSocialAccountForAdStory(workspaceId, story);
        if (socialAccountId === null) continue;
        const threadId = yield* attachExternalThread({
          workspaceId,
          socialAccountId,
          platformPostId: story.platformPostId,
          isAd: true,
          adId: story.adId,
        });
        if (threadId !== null) attached += 1;
      }
    }

    return attached;
  },
);

/**
 * Resolves a single Meta `adId` to its inbox `ThreadId` (reusing an existing
 * thread indexed by `adId`, or querying connected Meta ad accounts on demand
 * and attaching the ad's creative post).
 */
export const resolveAdThread = Effect.fn("Peal.Inbox.resolveAdThread")(function* (
  workspaceId: WorkspaceId,
  adId: string,
  preferredSocialAccountId?: SocialAccountId,
) {
  const threadIndex = yield* ThreadIndex;
  const existing = yield* threadIndex.page(
    workspaceId,
    { adId },
    { after: Option.none(), take: 1 },
  );
  if (existing.entries[0] !== undefined) return existing.entries[0].threadId;

  const adAccounts = yield* AccountIndex;
  const reaching = yield* Reaching;
  const adGate = yield* AdGate;
  const page = yield* adAccounts.page(workspaceId, { after: null, take: 50 });
  const metaAccounts = page.entries.filter(
    (account) => account.connected && account.networkAccountId.startsWith("meta:"),
  );

  for (const account of metaAccounts) {
    const story = yield* adGate
      .serial(
        account.networkAccountId,
        Effect.gen(function* () {
          const { adapter, reach } = yield* reaching.reach(
            account.networkAccountId,
            account.adAccountId,
          );
          if (adapter.adStory === undefined) return null;
          return yield* adapter.adStory({ ...reach, adId });
        }),
      )
      .pipe(Effect.orElseSucceed(() => null));
    if (story === null) continue;
    const socialAccountId =
      preferredSocialAccountId ?? (yield* matchSocialAccountForAdStory(workspaceId, story));
    if (socialAccountId === null) continue;
    return yield* attachExternalThread({
      workspaceId,
      socialAccountId,
      platformPostId: story.platformPostId,
      isAd: true,
      adId: story.adId,
    });
  }

  return null;
});

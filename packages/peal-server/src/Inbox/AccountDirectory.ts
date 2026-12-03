import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AccountIndex as SocialAccountIndex } from "peal-domain-social-accounts/Account/AccountIndex";
import { Platform } from "peal-domain-social-accounts/Platform";

/**
 * Which connected social accounts a platform's own account id names (a
 * Facebook Page or an Instagram account may be connected in several
 * workspaces): what Meta's events route needs, as an event names the
 * account by Meta's id, and what decides whether a Page's subscription to
 * its messages may be dropped. On the server it reads the social accounts'
 * index (`AccountDirectoryOverIndex`), which their `AccountLedger` keeps
 * with each account's id at its platform; in memory, `remember` fills it.
 */
export class AccountDirectory extends Context.Service<
  AccountDirectory,
  {
    readonly of: (
      platform: string,
      platformAccountId: string,
    ) => Effect.Effect<ReadonlyArray<SocialAccountId>>;
    readonly remember: (
      platform: string,
      platformAccountId: string,
      socialAccountId: SocialAccountId,
    ) => Effect.Effect<void>;
  }
>()("Peal/Inbox/AccountDirectory") {}

/** Over the social accounts' index: the accounts connected now, as their ledger wrote them. `remember` writes nothing there. */
export const AccountDirectoryOverIndex = Layer.effect(
  AccountDirectory,
  Effect.map(SocialAccountIndex, (index) =>
    AccountDirectory.of({
      of: (platform, platformAccountId) =>
        Schema.is(Platform)(platform)
          ? index.holding(platform, platformAccountId)
          : Effect.succeed([]),
      remember: () => Effect.void,
    }),
  ),
);

export const MemoryAccountDirectory = Layer.sync(AccountDirectory, () => {
  const rows = new Map<string, Set<SocialAccountId>>();
  return AccountDirectory.of({
    of: (platform, platformAccountId) =>
      Effect.sync(() => [...(rows.get(`${platform}/${platformAccountId}`) ?? [])]),
    remember: (platform, platformAccountId, socialAccountId) =>
      Effect.sync(() => {
        const key = `${platform}/${platformAccountId}`;
        rows.set(key, new Set([...(rows.get(key) ?? []), socialAccountId]));
      }),
  });
});

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/**
 * Which connected social accounts a platform's own account id names (a
 * Facebook Page or an Instagram account may be connected in several
 * workspaces): what Meta's events route needs, as an event names the
 * account by Meta's id. The social accounts model keeps that id
 * (`platformAccountId`) but serves it in no view yet: until it does, the
 * server keeps the directory in memory, filled with `remember` by the
 * sign-in that connects the social account (to add when the wiring is done).
 */
export class AccountDirectory extends Context.Service<
  AccountDirectory,
  {
    readonly of: (platform: string, platformAccountId: string) => Effect.Effect<ReadonlyArray<SocialAccountId>>;
    readonly remember: (platform: string, platformAccountId: string, socialAccountId: SocialAccountId) => Effect.Effect<void>;
  }
>()("Peal/Inbox/AccountDirectory") {}

export const MemoryAccountDirectory = Layer.sync(AccountDirectory, () => {
  const rows = new Map<string, Set<SocialAccountId>>();
  return AccountDirectory.of({
    of: (platform, platformAccountId) => Effect.sync(() => [...(rows.get(`${platform}/${platformAccountId}`) ?? [])]),
    remember: (platform, platformAccountId, socialAccountId) =>
      Effect.sync(() => {
        const key = `${platform}/${platformAccountId}`;
        rows.set(key, new Set([...(rows.get(key) ?? []), socialAccountId]));
      }),
  });
});

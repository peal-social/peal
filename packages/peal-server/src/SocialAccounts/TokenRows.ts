import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { Platform } from "peal-domain-social-accounts/Platform";

/** Where a token set came from: a member's sign-in, or a renewal. */
export type TokenSource = "signIn" | "renewal";

/** One token set of an account, sealed: never a token in clear. */
export interface TokenRow {
  readonly accountId: SocialAccountId;
  readonly generation: number;
  /** The platform the set is for, so a renewal finds its adapter without asking the model. */
  readonly platform: Platform;
  /** `<keyId>.<iv>.<ciphertext>`, bound to the account's id. */
  readonly sealed: string;
  readonly keyId: string;
  readonly source: TokenSource;
  readonly savedAt: Date;
}

/**
 * The sealed token sets of every account, outside the model: what the
 * social accounts model's `Tokens` external system keeps. Postgres in the server
 * (`social_accounts.tokens`), memory in tests and the local entry.
 */
export class TokenRows extends Context.Service<
  TokenRows,
  {
    /** Keeps a set under its generation; false when the account has that generation already. */
    readonly insert: (row: TokenRow) => Effect.Effect<boolean>;
    /** The account's newest set. */
    readonly latest: (accountId: SocialAccountId) => Effect.Effect<Option.Option<TokenRow>>;
    /** Every set of the account, oldest first. */
    readonly all: (accountId: SocialAccountId) => Effect.Effect<ReadonlyArray<TokenRow>>;
    /** The newest set of every other account on the platform: whether another holds the same grant. */
    readonly othersOn: (
      platform: Platform,
      except: SocialAccountId,
    ) => Effect.Effect<ReadonlyArray<TokenRow>>;
    /** Deletes every set of the account. */
    readonly remove: (accountId: SocialAccountId) => Effect.Effect<void>;
    /** Deletes one set of the account, by its generation. */
    readonly removeOne: (accountId: SocialAccountId, generation: number) => Effect.Effect<void>;
    /**
     * Runs `effect` while no other `exclusive` of the account runs, in any
     * process that shares the rows (a Postgres advisory lock held by a
     * transaction, released at its end): what keeps two renewals of one
     * set from both spending its refresh token, even once the gate's turn
     * that began the first has ended.
     */
    readonly exclusive: <A, E>(
      accountId: SocialAccountId,
      effect: Effect.Effect<A, E>,
    ) => Effect.Effect<A, E>;
  }
>()("Peal/SocialAccounts/TokenRows") {}

/** The rows in memory, fresh each time the Layer is built. */
export const MemoryTokenRows = Layer.sync(TokenRows, () => {
  const rows = new Map<string, Array<TokenRow>>();
  const locks = new Map<string, Semaphore.Semaphore>();
  const of = (accountId: SocialAccountId) => rows.get(accountId) ?? [];
  const lockOf = (accountId: SocialAccountId) => {
    const found = locks.get(accountId) ?? Semaphore.makeUnsafe(1);
    locks.set(accountId, found);
    return found;
  };
  return {
    exclusive: (accountId, effect) => Effect.suspend(() => lockOf(accountId).withPermit(effect)),
    insert: (row) =>
      Effect.sync(() => {
        const sets = of(row.accountId);
        if (sets.some((set) => set.generation === row.generation)) return false;
        rows.set(
          row.accountId,
          [...sets, row].sort((a, b) => a.generation - b.generation),
        );
        return true;
      }),
    latest: (accountId) => Effect.sync(() => Option.fromUndefinedOr(of(accountId).at(-1))),
    all: (accountId) => Effect.sync(() => of(accountId)),
    othersOn: (platform, except) =>
      Effect.sync(() =>
        [...rows.entries()].flatMap(([accountId, sets]) => {
          const newest = sets.at(-1);
          return accountId === except || newest === undefined || newest.platform !== platform
            ? []
            : [newest];
        }),
      ),
    remove: (accountId) => Effect.sync(() => void rows.delete(accountId)),
    removeOne: (accountId, generation) =>
      Effect.sync(
        () =>
          void rows.set(
            accountId,
            of(accountId).filter((set) => set.generation !== generation),
          ),
      ),
  };
});

import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

/** One value a sign-in keeps between its steps, sealed. */
export interface Kept {
  /** A digest: of the sign-in's state (`attempt:<sha256>`), or of a choice and an account offered in it. */
  readonly key: string;
  /** Sealed by the token cipher for this key: never a value in clear. */
  readonly sealed: string;
  readonly expiresAt: DateTime.Utc;
}

/**
 * What a sign-in keeps server side between leaving for the platform and
 * coming back, and between offering accounts and the member's pick: a
 * PKCE verifier, an instance's app, the token sets of the accounts a
 * sign-in reached. Each under a digest, sealed for that key, for as long
 * as its step lasts (15 minutes), and taken once: `take` reads and deletes
 * it. An expired value is never answered. Postgres in the server
 * (`social_accounts.sign_ins`), memory in tests and the local entry.
 */
export class SignInStore extends Context.Service<
  SignInStore,
  {
    readonly put: (kept: Kept) => Effect.Effect<void>;
    /** The value under `key`, once, if it has not expired; deleted either way. */
    readonly take: (key: string) => Effect.Effect<Option.Option<string>>;
    /** Deletes what expired before `now`. */
    readonly purge: (now: DateTime.Utc) => Effect.Effect<number>;
  }
>()("Peal/Platforms/SignInStore") {}

/** The store in memory, fresh each time the Layer is built. */
export const MemorySignInStore = Layer.sync(SignInStore, () => {
  const kept = new Map<string, Kept>();
  return SignInStore.of({
    put: (value) => Effect.sync(() => void kept.set(value.key, value)),
    take: (key) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;

        const found = kept.get(key);
        kept.delete(key);
        return found === undefined || DateTime.isLessThanOrEqualTo(found.expiresAt, now)
          ? Option.none()
          : Option.some(found.sealed);
      }),
    purge: (now) =>
      Effect.sync(() => {
        let removed = 0;
        for (const [key, value] of kept) {
          if (DateTime.isLessThanOrEqualTo(value.expiresAt, now)) {
            kept.delete(key);
            removed += 1;
          }
        }
        return removed;
      }),
  });
});

import { Context, Effect } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

/**
 * Generates an idempotency key for CSV post imports via Effect `SecureRandom`.
 * Pin via `Layer.succeed(NewImportKey, Effect.succeed("..."))` in tests.
 */
export const NewImportKey = Context.Reference<Effect.Effect<string>>("@peal/web/NewImportKey", {
  defaultValue: () => Effect.sync(() => SecureRandom.uuidV4Unsafe()),
});

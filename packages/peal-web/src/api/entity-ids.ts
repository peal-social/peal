import { Context, Effect, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Command } from "effect/ui";

/**
 * Generates an entity id suffix (`16` hex characters) via Effect `SecureRandom`.
 * Pin via `Layer.succeed(NewEntitySuffix, Effect.succeed("0000000000000001"))`
 * in `HtmlPlay` tests so create commands are deterministic without impure
 * `crypto.randomUUID()` calls inside `update`.
 */
export const NewEntitySuffix = Context.Reference<Effect.Effect<string>>(
  "@peal/web/NewEntitySuffix",
  {
    defaultValue: () =>
      Effect.sync(() => SecureRandom.uuidV4Unsafe().replaceAll("-", "").slice(0, 16)),
  },
);

/** Pure Effect UI Command that allocates a prefixed entity id (e.g. `post_…`, `ws_…`). */
export const AllocateIdCommand = Command.make(
  "peal/AllocateId",
  {
    args: Schema.Struct({ prefix: Schema.String }),
  },
  ({ prefix }) =>
    Effect.gen(function* allocate() {
      const next = yield* NewEntitySuffix;
      const suffix = yield* next;

      return `${prefix}_${suffix}`;
    }),
);

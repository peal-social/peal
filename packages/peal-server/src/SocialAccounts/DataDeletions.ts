import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The Meta apps whose users may ask Peal to delete their data. */
export const MetaApp = Schema.Literals(["facebook", "instagram", "threads"]);
export type MetaApp = typeof MetaApp.Type;

/**
 * One data deletion request a platform made for one of its users, as its
 * status page shows it: by the confirmation code the platform showed the
 * user, how many connected accounts it removed, and when. It names
 * nobody: no user id, no account, no workspace.
 */
export interface Deletion {
  readonly code: string;
  readonly app: MetaApp;
  readonly accountsRemoved: number;
  readonly requestedAt: DateTime.Utc;
  readonly completedAt: DateTime.Utc;
}

/**
 * The data deletion requests Peal answered, kept for their status page:
 * Postgres in the server (`social_accounts.data_deletions`), memory in
 * tests and the local entry.
 */
export class DataDeletions extends Context.Service<
  DataDeletions,
  {
    readonly record: (deletion: Deletion) => Effect.Effect<void>;
    readonly find: (code: string) => Effect.Effect<Option.Option<Deletion>>;
  }
>()("Peal/SocialAccounts/DataDeletions") {}

/** The store in memory, fresh each time the Layer is built. */
export const MemoryDataDeletions = Layer.sync(DataDeletions, () => {
  const kept = new Map<string, Deletion>();
  return DataDeletions.of({
    // A code is drawn once: a request recorded again under it changes nothing.
    record: (deletion) =>
      Effect.sync(() => {
        if (!kept.has(deletion.code)) kept.set(deletion.code, deletion);
      }),
    find: (code) => Effect.sync(() => Option.fromUndefinedOr(kept.get(code))),
  });
});

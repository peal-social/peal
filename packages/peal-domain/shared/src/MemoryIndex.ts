import * as Effect from "effect/Effect";

/** Updates a single entry in an in-memory index map when present. */
export const patchEntry = <K, V>(
  rows: Map<K, V>,
  key: K,
  patch: Partial<V> | ((current: V) => V),
): Effect.Effect<void> =>
  Effect.sync(() => {
    const row = rows.get(key);
    if (row !== undefined) {
      rows.set(key, typeof patch === "function" ? patch(row) : { ...row, ...patch });
    }
  });

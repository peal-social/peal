import { Option, Schema } from "effect";

// The workspaces this browser has seen a person open, so the switcher and
// the OAuth workspace picker can offer them: the access model answers a
// workspace's roster to its members, but nothing yet answers which
// workspaces a person belongs to (MIGRATION.md in this folder). Each id is
// checked again against the model before it is shown, and one it refuses
// is forgotten; the session's active workspace seeds the list on a new
// browser. The list goes once the server answers a person's workspaces.

/** The key a person's list is kept under, in `localStorage`. */
export const knownKey = (userId: string): string => `peal.workspaces.${userId}`;

const decodeIds = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String))
);

/** The storage the list lives in, where the browser lets the page use it. */
const storage = (): Option.Option<Storage> => {
  try {
    return Option.fromNullishOr(globalThis.localStorage);
  } catch {
    return Option.none();
  }
};

/** The ids kept for a person, newest first. */
export const knownIds = (userId: string): readonly string[] =>
  Option.getOrElse(
    Option.flatMap(storage(), (kept) =>
      Option.flatMap(
        Option.fromNullOr(kept.getItem(knownKey(userId))),
        decodeIds
      )
    ),
    () => []
  );

const write = (userId: string, ids: readonly string[]): void => {
  Option.map(storage(), (kept) => {
    try {
      kept.setItem(knownKey(userId), JSON.stringify(ids));
    } catch {
      // A full or blocked storage keeps the list as it was.
    }

    return ids;
  });
};

/** Each id once, in the order first given. */
export const uniqueIds = (ids: readonly string[]): readonly string[] => [
  ...new Set(ids.filter((id) => id !== "")),
];

/** Keeps `ids` first in a person's list, and returns the whole list. */
export const rememberIds = (
  userId: string,
  ids: readonly string[]
): readonly string[] => {
  const all = uniqueIds([...ids, ...knownIds(userId)]);

  write(userId, all);

  return all;
};

/** Forgets ids the model refused for a person. */
export const forgetIds = (userId: string, ids: readonly string[]): void => {
  const gone = new Set(ids);

  write(
    userId,
    knownIds(userId).filter((id) => !gone.has(id))
  );
};

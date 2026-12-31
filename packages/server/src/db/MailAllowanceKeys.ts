import * as Effect from "effect/Effect";
import { sha256Hex } from "./OperationalStoreTypes.ts";

const HASH_CHARS = 64;

/** The key of one daily mail counter. It ends in the hash of whom it counts for. */
export const mailAllowanceKey = ({
  name,
  subject,
}: {
  readonly name: string;
  readonly subject: string;
}): Effect.Effect<string> => Effect.map(sha256Hex(subject), (hash) => `${name}:${hash}`);

/** What the counters of these people, workspaces and addresses end in. */
export const mailAllowanceHashes = (
  subjects: readonly string[],
): Effect.Effect<readonly string[]> =>
  Effect.forEach([...new Set(subjects)], sha256Hex, { concurrency: "unbounded" });

export const hashInMailAllowanceKey = (key: string): string => key.slice(-HASH_CHARS);

/** Whom the counters of one person count for: their account, and each address they had. */
export const mailSubjectsOfUser = (
  userId: string,
  emails: readonly string[],
): readonly string[] => [userId, ...emails.map((email) => email.toLowerCase())];

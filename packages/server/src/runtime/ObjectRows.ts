import type { SqlClient } from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";

/**
 * Stores rows of one domain object, or none unless `condition` holds. Each value is a parameter of
 * its own: the driver sends an array of them as text with every quote escaped, which more than
 * doubles the time a view of several megabytes takes.
 */
export const upsertRowsWhen = (
  sql: SqlClient,
  condition: Fragment,
  {
    at,
    entries,
    object,
  }: {
    readonly at: number;
    readonly entries: readonly (readonly [key: string, value: string])[];
    readonly object: string;
  },
) => sql`
  INSERT INTO alchemy_domain_objects (object, key, value, at)
  SELECT ${object}::text, entry.key, entry.value, ${at}::bigint
  FROM (
    VALUES ${sql.join(", ", false)(entries.map(([key, value]) => sql`(${key}::text, ${value}::text)`))}
  ) AS entry(key, value)
  WHERE ${condition}
  ON CONFLICT (object, key) DO UPDATE SET value = excluded.value, at = excluded.at
`;

/** Deletes rows of one domain object, or none unless `condition` holds. */
export const deleteKeysWhen = (
  sql: SqlClient,
  condition: Fragment,
  { keys, object }: { readonly keys: readonly string[]; readonly object: string },
) => sql`
  DELETE FROM alchemy_domain_objects
  WHERE object = ${object} AND key = ANY(${keys}::text[]) AND ${condition}
`;

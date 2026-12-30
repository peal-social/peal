import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long an app that registered itself can wait for the first person to approve it. */
export const UNUSED_OAUTH_CLIENT_RETENTION_MS = 30 * DAY_MS;

const BATCH_SIZE = 1000;
const MAX_BATCHES = 50;

const TablesPresentSchema = Schema.Struct({ present: Schema.Boolean });
const DeletedClientSchema = Schema.Struct({ id: Schema.String });

/**
 * Deletes apps that registered themselves without an account and that nobody ever approved.
 * Registration is open to anyone, so these rows would otherwise pile up without end.
 *
 * An app someone approved once stays, even with its access revoked: it keeps using its client id,
 * and couldn't ask for access again without the row. `markOAuthClientUsed` tells them apart.
 */
export const pruneUnusedOAuthClients = (
  sql: SqlClient,
  olderThanMs: number,
): Effect.Effect<number, SqlError.SqlError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const findTables = SqlSchema.findOneOption({
      Request: Schema.Void,
      Result: TablesPresentSchema,
      execute: () => sql`
        SELECT
          to_regclass('"oauthClient"') IS NOT NULL
          AND to_regclass('"oauthConsent"') IS NOT NULL
          AND to_regclass('"oauthRefreshToken"') IS NOT NULL
          AND to_regclass('"oauthAccessToken"') IS NOT NULL
          AND to_regclass('peal_oauth_apps') IS NOT NULL AS present
      `,
    });
    const maybeTables = yield* findTables(undefined);
    if (Option.isNone(maybeTables) || !maybeTables.value.present) {
      return 0;
    }

    const createdBefore = DateTime.formatIso(DateTime.makeUnsafe(olderThanMs));
    const deleteBatch = SqlSchema.findAll({
      Request: Schema.Void,
      Result: DeletedClientSchema,
      execute: () => sql`
        DELETE FROM "oauthClient"
        WHERE id IN (
          SELECT c.id FROM "oauthClient" c
          WHERE c."createdAt" < ${createdBefore}::timestamptz
            AND c."updatedAt" <= c."createdAt"
            AND c."userId" IS NULL
            AND c."referenceId" IS NULL
            AND NOT EXISTS (SELECT 1 FROM peal_oauth_apps a WHERE a.client_id = c."clientId")
            AND NOT EXISTS (SELECT 1 FROM "oauthConsent" g WHERE g."clientId" = c."clientId")
            AND NOT EXISTS (SELECT 1 FROM "oauthRefreshToken" r WHERE r."clientId" = c."clientId")
            AND NOT EXISTS (SELECT 1 FROM "oauthAccessToken" t WHERE t."clientId" = c."clientId")
          LIMIT ${BATCH_SIZE}
        )
        RETURNING id
      `,
    });

    let total = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const deleted = yield* deleteBatch(undefined);
      total += deleted.length;
      if (deleted.length < BATCH_SIZE) {
        break;
      }
    }

    return total;
  });

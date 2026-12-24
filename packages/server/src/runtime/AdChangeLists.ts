import { maxAdProposalsLength, shortenAdAccounts, shortenAdProposals } from "@peal/domain";
import { AdAccountStatus, AdChangeStatus } from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

/** A list within its limits is shorter than this, in bytes, with the rest of its view. */
const MAX_STORED_BYTES = 4 * maxAdProposalsLength;
/** How much of a list is read at once, in characters: a message holds this much in any language. */
const PART_LENGTH = 8 * 1024 * 1024;

const JsonText = Schema.fromJsonString(Schema.Unknown);
const isStoredAds = Schema.is(
  Schema.Struct({
    state: Schema.Struct({
      accounts: Schema.Record(
        Schema.String,
        Schema.Struct({
          currentMonthSpendCents: Schema.Finite,
          displayName: Schema.String,
          status: AdAccountStatus,
        }),
      ),
      proposals: Schema.Record(Schema.String, Schema.Struct({ status: AdChangeStatus })),
    }),
  }),
);

/**
 * Shortens the lists of ad changes and ad accounts that earlier versions let grow without limit.
 * Until then each read would load all of a list, and one above 64 MiB can't be loaded at all. Runs
 * before anything reads them.
 */
export const shortenAdChangeLists = (sql: SqlClient) =>
  Effect.gen(function* () {
    const tooLong = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ length: Schema.Int, object: Schema.String }),
      execute: () => sql`
        SELECT object, length(value) AS length FROM alchemy_domain_objects
        WHERE object >= 'Peal.WorkspaceAdsView/' AND object < 'Peal.WorkspaceAdsView0'
          AND key = 'snapshot' AND octet_length(value) > ${MAX_STORED_BYTES}
      `,
    })(undefined);
    for (const { length, object } of tooLong) {
      const parts: string[] = [];
      for (let start = 1; start <= length; start += PART_LENGTH) {
        const { part } = yield* SqlSchema.findOne({
          Request: Schema.Void,
          Result: Schema.Struct({ part: Schema.String }),
          execute: () => sql`
            SELECT substr(value, ${start}::int, ${PART_LENGTH}::int) AS part
            FROM alchemy_domain_objects WHERE object = ${object} AND key = 'snapshot'
          `,
        })(undefined);
        parts.push(part);
      }
      const snapshot = yield* Schema.decodeEffect(JsonText)(parts.join(""));
      if (isStoredAds(snapshot)) {
        const { state } = snapshot;
        const value = yield* Schema.encodeEffect(JsonText)({
          ...snapshot,
          state: {
            ...state,
            accounts: shortenAdAccounts(state.accounts),
            proposals: shortenAdProposals(state.proposals),
          },
        });
        yield* sql`
          UPDATE alchemy_domain_objects SET value = ${value}
          WHERE object = ${object} AND key = 'snapshot'
        `;
      }
    }
  });

/**
 * Deletes what `WorkspaceAds` logged of ad changes and ad accounts it lists no more. The library
 * folds the whole log again when an ad account is scrubbed, so this runs right before: a workspace
 * that made and rejected thousands of proposals, or connected and disconnected as many accounts,
 * would otherwise have all of them loaded each time.
 */
export const forgetUnlistedAds = (
  sql: SqlClient,
  workspaceId: string,
): Effect.Effect<void, SqlError.SqlError> => {
  const view = `Peal.WorkspaceAdsView/${workspaceId}`;

  return Effect.asVoid(sql`
    WITH listed AS (
      SELECT 'AdChangeProposal/' || json_object_keys(value::json #> '{state,proposals}') AS source
      FROM alchemy_domain_objects
      WHERE object = ${view} AND key = 'snapshot'
      UNION ALL
      SELECT 'AdAccount/' || json_object_keys(value::json #> '{state,accounts}')
      FROM alchemy_domain_objects
      WHERE object = ${view} AND key = 'snapshot'
    ), logged AS (
      SELECT key, coalesce(value::json -> 'delivery', value::json) ->> 'source' AS source
      FROM alchemy_domain_objects
      WHERE object = ${view} AND key >= 'in:' AND key < 'in;'
    )
    DELETE FROM alchemy_domain_objects
    WHERE object = ${view} AND key IN (
      SELECT key FROM logged
      WHERE (starts_with(source, 'AdChangeProposal/') OR starts_with(source, 'AdAccount/'))
        AND NOT EXISTS (SELECT 1 FROM listed WHERE listed.source = logged.source)
    )
  `);
};

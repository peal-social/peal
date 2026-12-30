import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { pruneUnusedOAuthClients } from "../src/auth/OAuthClientRetention.ts";
import { findPrivateNetworkRedirect } from "../src/auth/OAuthRedirects.ts";

const FULL_BATCH = 1000;

/** A database that deletes as many rows in each batch as it is told, and then none. */
const makeDatabase = (options: {
  readonly deletes: (batch: number) => number;
  readonly migrated: boolean;
}) =>
  Effect.gen(function* () {
    const batches = { count: 0 };
    const unsupported = new SqlError.SqlError({
      reason: new SqlError.ConnectionError({ cause: "unsupported", message: "unsupported" }),
    });
    const answer = (query: string) =>
      Effect.sync(() => {
        if (!query.includes("DELETE FROM")) {
          return [{ present: options.migrated }];
        }
        batches.count += 1;

        return Array.from({ length: options.deletes(batches.count) }, (_, index) => ({
          id: `client_${String(index)}`,
        }));
      });
    const connection: Connection = {
      execute: answer,
      executeRaw: answer,
      executeStream: () => Stream.fail(unsupported),
      executeUnprepared: answer,
      executeValues: () => Effect.fail(unsupported),
      executeValuesUnprepared: () => Effect.fail(unsupported),
    };
    const sql = yield* SqlClient.make({
      acquirer: Effect.succeed(connection),
      compiler: PgClient.makeCompiler(),
      driver: "pg",
      spanAttributes: [],
    }).pipe(Effect.provide(Reactivity.layer));

    return { batches, sql };
  });

describe("deleting the apps nobody approved", () => {
  it.effect("waits for the tables of a database that isn't set up yet", () =>
    Effect.gen(function* () {
      const { batches, sql } = yield* makeDatabase({ deletes: () => 1, migrated: false });
      const deleted = yield* pruneUnusedOAuthClients(sql, 0);

      expect({ batches: batches.count, deleted }).toEqual({ batches: 0, deleted: 0 });
    }),
  );

  it.effect("goes on while there may be more, and stops after a batch that isn't full", () =>
    Effect.gen(function* () {
      const { batches, sql } = yield* makeDatabase({
        deletes: (batch) => (batch === 1 ? FULL_BATCH : 3),
        migrated: true,
      });
      const deleted = yield* pruneUnusedOAuthClients(sql, 0);

      expect({ batches: batches.count, deleted }).toEqual({ batches: 2, deleted: FULL_BATCH + 3 });
    }),
  );

  it.effect("leaves the rest of a flood to the next run", () =>
    Effect.gen(function* () {
      const { batches, sql } = yield* makeDatabase({ deletes: () => FULL_BATCH, migrated: true });
      yield* pruneUnusedOAuthClients(sql, 0);

      expect(batches.count).toBe(50);
    }),
  );
});

describe("a redirect address inside a private network", () => {
  it("is found over http too, and among the changes to an app", () => {
    const inside = "http://10.0.0.8/callback";

    expect(findPrivateNetworkRedirect({ redirect_uris: [inside] })).toBe(inside);
    expect(findPrivateNetworkRedirect({ update: { redirect_uris: [inside] } })).toBe(inside);
  });

  it("is not an app link that looks like one, nor text that is no address", () => {
    const others = ["cursor://10.0.0.8/callback", "not an address"];

    expect(findPrivateNetworkRedirect({ redirect_uris: others })).toBeUndefined();
  });
});

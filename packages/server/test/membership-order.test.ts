import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

describe.skipIf(postgresUrl.length === 0)("the workspaces of a person, on PostgreSQL", () => {
  const sqlLayer = makePostgresSqlLayer(Redacted.make(postgresUrl), 1);

  it.live("are listed in the order they were joined, wherever the rows are stored", () =>
    Effect.gen(function* () {
      const { listMembershipsForUser, upsertMembership } = yield* OperationalStore;
      const sql = yield* SqlClient;
      const suffix = globalThis.crypto.randomUUID().replaceAll("-", "");
      const userId = `user_order_${suffix}`;
      const [a, b, c] = [`ws_a_${suffix}`, `ws_b_${suffix}`, `ws_c_${suffix}`] as const;
      yield* Effect.forEach(
        [a, b, c],
        (workspaceId) =>
          upsertMembership({
            email: "maya@northstar.example",
            mfaEnabled: false,
            name: "Maya",
            role: "editor",
            userId,
            workspaceId,
          }),
        { concurrency: 1 },
      );
      yield* sql`
        UPDATE peal_workspace_memberships SET created_at = now() - interval '1 day'
        WHERE workspace_id = ${c}
      `;

      const listed = yield* listMembershipsForUser(userId);
      expect(listed.map(({ workspaceId }) => workspaceId)).toEqual([c, a, b]);
    }).pipe(Effect.provide([sqlLayer, OperationalStorePostgres.pipe(Layer.provide(sqlLayer))])),
  );
});

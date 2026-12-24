import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { randomTokenHex } from "../src/http/HttpHelpers.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

const keepsRevocation = Effect.gen(function* () {
  const store = yield* OperationalStore;
  const id = randomTokenHex(8);
  const record = {
    expiresAtMs: Date.UTC(2027, 0, 10),
    kind: "review" as const,
    metadataJson: "{}",
    resourceId: `rvb_${id}`,
    revoked: false,
    tokenHash: `hash_${id}`,
    workspaceId: `ws_${id}`,
  };
  yield* store.saveVisitorToken(record);
  yield* store.revokeVisitorTokenByResource(record.workspaceId, "review", record.resourceId);
  yield* store.saveVisitorToken(record);
  expect((yield* store.findVisitorTokenByHash(record.tokenHash))?.revoked).toBe(true);
});

describe("a revoked share link stays revoked when it is saved again", () => {
  it.live("in memory", () => keepsRevocation.pipe(Effect.provide(OperationalStoreMemory)));

  it.live.skipIf(postgresUrl.length === 0)("in PostgreSQL", () =>
    keepsRevocation.pipe(
      Effect.provide(
        OperationalStorePostgres.pipe(
          Layer.provideMerge(makePostgresSqlLayer(Redacted.make(postgresUrl), 2)),
        ),
      ),
      Effect.orDie,
    ),
  );
});

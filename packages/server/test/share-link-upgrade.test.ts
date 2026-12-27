import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import {
  ensureOperationalTables,
  OperationalStore,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { randomTokenHex } from "../src/http/HttpHelpers.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";
const DAY_MS = 86_400_000;

describe.skipIf(postgresUrl.length === 0)("upgrading an existing installation", () => {
  it.live("adds the mail allowances and ends links that would outlive the maximum lifetime", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const store = yield* OperationalStore;
      const id = randomTokenHex(8);
      const createdMs = Date.now();
      const link = (name: string, days: number) => ({
        expiresAtMs: createdMs + days * DAY_MS,
        kind: "review" as const,
        metadataJson: "{}",
        resourceId: `rvb_${name}_${id}`,
        revoked: false,
        tokenHash: `${name}_${id}`,
        workspaceId: `ws_${id}`,
      });
      yield* store.saveVisitorToken(link("years", 3650));
      yield* store.saveVisitorToken(link("week", 7));
      yield* sql`DROP TABLE IF EXISTS peal_mail_allowances`;

      yield* ensureOperationalTables(sql);

      const years = yield* store.findVisitorTokenByHash(`years_${id}`);
      const week = yield* store.findVisitorTokenByHash(`week_${id}`);
      expect(years?.expiresAtMs).toBeLessThan(createdMs + 31 * DAY_MS);
      expect(week?.expiresAtMs).toBe(createdMs + 7 * DAY_MS);
      const taken = yield* store.takeMailAllowance([{ key: `upgrade:${id}`, limit: 1 }], createdMs);
      expect(taken).toBe(true);
    }).pipe(
      Effect.provide(
        OperationalStorePostgres.pipe(
          Layer.provideMerge(makePostgresSqlLayer(Redacted.make(postgresUrl), 2)),
        ),
      ),
      Effect.orDie,
    ),
  );

  it.live("takes up again what an earlier version left of a deleted account", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const store = yield* OperationalStore;
      const id = `upgrade_${randomTokenHex(8)}`;
      const enqueueFailed = Effect.fn(function* (kind: "userCleanup" | "webhookDelivery") {
        const jobId = `${kind}_${id}`;
        yield* store.enqueueJob({
          fingerprint: null,
          id: jobId,
          kind,
          maxAttempts: 5,
          payloadJson: "{}",
          runAtMs: Date.now() + DAY_MS,
          targetRef: id,
          workspaceId: id,
        });
        yield* store.failJob({
          workspaceId: id,
          jobId,
          reason: "PostHog is down",
          retryAtMs: null,
        });
      });
      yield* enqueueFailed("userCleanup");
      yield* enqueueFailed("webhookDelivery");
      yield* sql`DROP TABLE IF EXISTS peal_mail_allowances`;

      yield* ensureOperationalTables(sql);

      const cleanup = yield* store.getJob(`userCleanup_${id}`);
      expect(cleanup).toMatchObject({ attempts: 0, status: "pending" });
      expect(cleanup?.runAtMs).toBeLessThan(Date.now() + DAY_MS / 2);
      const webhook = yield* store.getJob(`webhookDelivery_${id}`);
      expect(webhook?.status).toBe("failed");
      yield* store.deleteWorkspaceData(id);
    }).pipe(
      Effect.provide(
        OperationalStorePostgres.pipe(
          Layer.provideMerge(makePostgresSqlLayer(Redacted.make(postgresUrl), 2)),
        ),
      ),
      Effect.orDie,
    ),
  );
});

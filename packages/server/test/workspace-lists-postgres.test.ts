import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { decodeJson, makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const VIEW = `Peal.WorkspaceAdsView/${reviewWorkspaceId}`;
const MEBIBYTE = 1024 * 1024;
/** The most one proposal can hold. */
const LONG_TEXT = "x".repeat(5000);

/** Enough to be far over the limits. The live database has little memory, so it is not the most. */
const LAST_STORED = 11_000;

const Proposals = Schema.Record(Schema.String, Schema.Struct({ status: Schema.String }));

type Server = Effect.Success<ReturnType<typeof makeReviewServer>>;

const readProposals = (server: Server) =>
  Effect.gen(function* () {
    const { status, text } = yield* server.request(
      `/v1/WorkspaceAds/${reviewWorkspaceId}`,
      undefined,
      "owner_token",
    );
    expect(status).toBe(200);
    const view = yield* decodeJson(Schema.NullOr(Schema.Struct({ proposals: Proposals })), text);

    return { proposals: view?.proposals ?? {}, size: text.length };
  });

const propose = (server: Server, proposalId: string, text: string, token = "owner_token") =>
  server.v1("ProposeAdChange", token, {
    adAccountId: "ad_missing",
    campaignId: null,
    currentValue: "",
    estimatedDailySpendDeltaCents: 0,
    field: text,
    kind: "pauseCampaign",
    linkedPostId: null,
    network: "meta",
    proposalId,
    proposedDailyBudgetCents: 0,
    proposedValue: text,
    rationale: text,
    targetRef: text,
    workspaceId: reviewWorkspaceId,
  });
const reject = (server: Server, proposalId: string) =>
  server.v1("RejectAdChange", "owner_token", {
    proposalId,
    reason: "No",
    workspaceId: reviewWorkspaceId,
  });

const onceListed = (server: Server, proposalId: string, status: string) =>
  Effect.gen(function* () {
    let view = yield* readProposals(server);
    for (let attempt = 0; view.proposals[proposalId]?.status !== status && attempt < 200;) {
      attempt += 1;
      yield* Effect.sleep("25 millis");
      view = yield* readProposals(server);
    }
    expect(view.proposals[proposalId]?.status).toBe(status);

    return view;
  });

const inDatabase = (databaseUrl: string) =>
  Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1));

const storedSize = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const found = yield* SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ size: Schema.Int }),
    execute: () => sql`
      SELECT octet_length(value) AS size FROM alchemy_domain_objects
      WHERE object = ${VIEW} AND key = 'snapshot'
    `,
  })(undefined);

  return found.size;
});

describe.skipIf(postgresUrl.length === 0)("the ad changes of a workspace on PostgreSQL", () => {
  it.live(
    "are refused once too many are open, and done ones leave the list",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* makeReviewServer({ postgresUrl: databaseUrl });
            // 220 that were rejected: twice what the list may hold together.
            for (let index = 0; index < 220; index += 1) {
              const id = `prop_old_${String(index)}`;
              expect((yield* propose(server, id, LONG_TEXT)).status).toBe(200);
              expect((yield* reject(server, id)).status).toBe(200);
            }
            const done = yield* onceListed(server, "prop_old_219", "rejected");
            expect(done.size).toBeLessThan(2.1 * MEBIBYTE);
            expect(done.proposals["prop_old_0"]).toBeUndefined();

            let answer = yield* propose(server, "prop_0", "Short");
            for (let index = 1; answer.status === 200 && index < 300; index += 1) {
              yield* onceListed(server, `prop_${String(index - 1)}`, "pendingApproval");
              answer = yield* propose(server, `prop_${String(index)}`, "Short");
            }
            expect(answer.status).toBe(409);
            expect(answer.text).toContain("WorkspaceListFull");
            const full = yield* readProposals(server);
            const open = Object.values(full.proposals).filter(
              ({ status }) => status === "pendingApproval",
            );
            expect(open).toHaveLength(100);

            // Someone who may not propose here isn't told how full the list is.
            const outsider = yield* propose(server, "prop_outsider", "Short", "agent_token");
            expect(outsider.status).toBe(403);
            expect(outsider.text).not.toContain("WorkspaceListFull");

            expect((yield* reject(server, "prop_0")).status).toBe(200);
            yield* onceListed(server, "prop_0", "rejected");
            expect((yield* propose(server, "prop_again", "Short")).status).toBe(200);
          }),
        );
        const size = yield* storedSize.pipe(inDatabase(databaseUrl));
        expect(size).toBeLessThan(2.3 * MEBIBYTE);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "load again when an earlier version stored too many of them",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const start = makeReviewServer({ postgresUrl: databaseUrl });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            expect((yield* propose(server, "prop_first", "Short")).status).toBe(200);
            yield* onceListed(server, "prop_first", "pendingApproval");
          }),
        );
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* sql`
            WITH first AS (
              SELECT value, (value::json #> '{state,proposals,prop_first}')::text AS proposal
              FROM alchemy_domain_objects WHERE object = ${VIEW} AND key = 'snapshot'
            ), more AS (
              SELECT string_agg(
                '"prop_' || n || '":' || replace(
                  replace(proposal, '"rationale":"Short"', '"rationale":"' || repeat('x', 20000) || '"'),
                  '"pendingApproval"',
                  CASE WHEN n % 2 = 0 THEN '"rejected"' ELSE '"pendingApproval"' END
                ), ',' ORDER BY n
              ) AS proposals
              FROM first, generate_series(10000, ${LAST_STORED}::int) AS n
            )
            UPDATE alchemy_domain_objects
            SET value = (
              SELECT replace(value, '"proposals":{', '"proposals":{' || proposals || ',')
              FROM first, more
            )
            WHERE object = ${VIEW} AND key = 'snapshot'
          `;
        }).pipe(inDatabase(databaseUrl));
        const stored = yield* storedSize.pipe(inDatabase(databaseUrl));
        expect(stored).toBeGreaterThan(19 * MEBIBYTE);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            const { proposals, size } = yield* readProposals(server);
            expect(size).toBeLessThan(2.1 * MEBIBYTE);
            expect(proposals["prop_10999"]?.status).toBe("pendingApproval");
            expect(proposals["prop_10001"]).toBeUndefined();
            expect(proposals["prop_11000"]).toBeUndefined();
            expect((yield* reject(server, "prop_first")).status).toBe(200);
          }),
        );
      }).pipe(Effect.scoped),
    60_000,
  );
});

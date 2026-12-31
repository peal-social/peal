import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount } from "@peal/domain";
import { AdAccountId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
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

const propose = (
  server: Server,
  {
    proposalId,
    text,
    token = "owner_token",
  }: { readonly proposalId: string; readonly text: string; readonly token?: string },
) =>
  server.v1("ProposeAdChange", {
    input: {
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
    },
    token,
  });

const reject = (server: Server, proposalId: string) =>
  server.v1("RejectAdChange", {
    input: {
      proposalId,
      reason: "No",
      workspaceId: reviewWorkspaceId,
    },
    token: "owner_token",
  });

const onceListed = (
  server: Server,
  { proposalId, status }: { readonly proposalId: string; readonly status: string },
) =>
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

const Accounts = Schema.Record(Schema.String, Schema.Struct({ displayName: Schema.String }));

const connectAdAccount = (
  server: Server,
  { adAccountId, displayName }: { readonly adAccountId: string; readonly displayName: string },
) =>
  Effect.gen(function* () {
    const sysHeaders = yield* server.auth.internalSystemHeaders("workspace-lists-postgres-test");
    const outcome = yield* server.peal
      .ConnectAdAccount(
        new ConnectAdAccount({
          adAccountId: AdAccountId.make(adAccountId),
          defaultAttributionWindow: "7d_click",
          displayName,
          externalAccountId: "act_1",
          network: "meta",
          vaultRef: "vault",
          workspaceId: reviewWorkspaceId,
        }),
        { headers: sysHeaders },
      )
      .pipe(Effect.result);

    if (Result.isFailure(outcome)) {
      return {
        status: outcome.failure._tag === "WorkspaceListFull" ? 409 : 403,
        text: JSON.stringify({ _tag: outcome.failure._tag }),
      };
    }

    return { status: 200, text: "" };
  });

/** The ad accounts that are listed, once `isReady`. */
const accountsOnce = (
  server: Server,
  isReady: (accounts: typeof Accounts.Type) => boolean,
): Effect.Effect<{ readonly count: number; readonly size: number }> =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const { text } = yield* server.request(
        `/v1/WorkspaceAds/${reviewWorkspaceId}`,
        undefined,
        "owner_token",
      );
      const view = yield* decodeJson(Schema.NullOr(Schema.Struct({ accounts: Accounts })), text);
      if (view !== null && isReady(view.accounts)) {
        return { count: Object.keys(view.accounts).length, size: text.length };
      }
      yield* Effect.sleep("25 millis");
    }

    return yield* Effect.die("The list of ad accounts did not follow");
  }).pipe(Effect.orDie);

describe.skipIf(postgresUrl.length === 0)("the ads of a workspace on PostgreSQL", () => {
  it.live(
    "refuse one ad account too many, and still take one that is there again",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const server = yield* makeReviewServer({ postgresUrl: databaseUrl });
        // The longest a name gets once it is stored: six characters for each of these.
        const longest = "\u0001".repeat(1000);
        for (let index = 0; index < 100; index += 1) {
          const { status } = yield* connectAdAccount(server, {
            adAccountId: `ad_${String(index)}`,
            displayName: longest,
          });
          expect(status).toBe(200);
        }
        yield* accountsOnce(server, (accounts) => accounts["ad_99"] !== undefined);

        const refused = yield* connectAdAccount(server, {
          adAccountId: "ad_100",
          displayName: "One more",
        });
        expect(refused.status).toBe(409);
        expect(refused.text).toContain("WorkspaceListFull");

        expect(
          (yield* connectAdAccount(server, { adAccountId: "ad_7", displayName: "Renamed" })).status,
        ).toBe(200);
        const { count, size } = yield* accountsOnce(
          server,
          (accounts) => accounts["ad_7"]?.displayName === "Renamed",
        );
        expect(count).toBe(100);
        expect(size).toBeLessThan(0.7 * MEBIBYTE);
      }).pipe(Effect.scoped),
    60_000,
  );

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
              expect((yield* propose(server, { proposalId: id, text: LONG_TEXT })).status).toBe(
                200,
              );
              expect((yield* reject(server, id)).status).toBe(200);
            }
            const done = yield* onceListed(server, {
              proposalId: "prop_old_219",
              status: "rejected",
            });
            expect(done.size).toBeLessThan(2.1 * MEBIBYTE);
            expect(done.proposals["prop_old_0"]).toBeUndefined();

            let answer = yield* propose(server, { proposalId: "prop_0", text: "Short" });
            for (let index = 1; answer.status === 200 && index < 300; index += 1) {
              yield* onceListed(server, {
                proposalId: `prop_${String(index - 1)}`,
                status: "pendingApproval",
              });
              answer = yield* propose(server, {
                proposalId: `prop_${String(index)}`,
                text: "Short",
              });
            }
            expect(answer.status).toBe(409);
            expect(answer.text).toContain("WorkspaceListFull");
            const full = yield* readProposals(server);
            const open = Object.values(full.proposals).filter(
              ({ status }) => status === "pendingApproval",
            );
            expect(open).toHaveLength(100);

            // Someone who may not propose here isn't told how full the list is.
            const outsider = yield* propose(server, {
              proposalId: "prop_outsider",
              text: "Short",
              token: "agent_token",
            });
            expect(outsider.status).toBe(403);
            expect(outsider.text).not.toContain("WorkspaceListFull");

            expect((yield* reject(server, "prop_0")).status).toBe(200);
            yield* onceListed(server, { proposalId: "prop_0", status: "rejected" });
            expect(
              (yield* propose(server, { proposalId: "prop_again", text: "Short" })).status,
            ).toBe(200);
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
            expect(
              (yield* propose(server, { proposalId: "prop_first", text: "Short" })).status,
            ).toBe(200);
            yield* onceListed(server, { proposalId: "prop_first", status: "pendingApproval" });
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

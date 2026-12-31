import { describe, expect, it } from "@effect/vitest";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import { randomTokenHex } from "../src/http/HttpHelpers.ts";
import { BatchCreated, decodeJson, makeReviewServer, PublicBatch } from "./review-harness.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

describe.skipIf(postgresUrl.length === 0)("review approvals on PostgreSQL", () => {
  it.live(
    "commits a decision only for the reviewed revision, and keeps mail limits across restarts",
    () =>
      Effect.gen(function* () {
        const id = randomTokenHex(6);
        const workspaceId = WorkspaceId.make(`ws_pg_${id}`);
        const postId = `post_${id}`;
        const start = makeReviewServer({ postgresUrl, workspaceId });

        const token = yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            expect((yield* server.createPost(postId, { text: "Reviewed copy" })).status).toBe(200);
            const created = yield* server.createBatch([postId]);
            expect(created.status).toBe(201);
            const batch = yield* decodeJson(BatchCreated, created.text);

            const digestNow = Effect.gen(function* () {
              const page = yield* server.request(`/api/public/review/${batch.token}`);
              const { posts } = yield* decodeJson(PublicBatch, page.text);

              return posts[0]?.contentDigest ?? "";
            });
            const decide = (contentDigest: string) =>
              server.request(`/api/public/review/${batch.token}/decisions`, {
                body: { contentDigest, decision: "approved", postId, reviewerName: "Client" },
              });

            const seen = yield* digestNow;
            expect((yield* server.updatePost(postId, "Swapped copy")).status).toBe(200);
            expect((yield* decide(seen)).status).toBe(409);
            let current = yield* digestNow;
            for (let attempt = 0; current === seen && attempt < 40; attempt += 1) {
              yield* Effect.sleep("50 millis");
              current = yield* digestNow;
            }
            expect((yield* decide(current)).status).toBe(200);

            for (let index = 0; index < 10; index += 1) {
              yield* server.createBatch([postId], {
                recipientEmail: `client_${id}@client.example`,
              });
            }
            const sentEmails = yield* server.mailer.getSentEmails;
            expect(sentEmails.filter((mail) => mail.email.kind === "reviewBatchReady").length).toBe(
              10,
            );
            expect(
              sentEmails.filter((mail) => mail.email.kind === "reviewDecisionRecorded").length,
            ).toBe(1);

            return batch.token;
          }),
        );

        // A new process keeps the link and the used-up allowance.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            expect((yield* server.request(`/api/public/review/${token}`)).status).toBe(200);
            const limited = yield* server.createBatch([postId], {
              recipientEmail: `client_${id}@client.example`,
            });
            expect(limited.status).toBe(201);
            expect(limited.text).toContain('"emailStatus":"limited"');
            expect((yield* server.mailer.getSentEmails).length).toBe(0);
          }),
        );
      }),
    60_000,
  );
});

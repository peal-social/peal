import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { PublicHttp } from "../src/Outbound/PublicHttp.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

/** A valid 1×1 PNG. */
const png = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const served = (publicHttp?: typeof PublicHttp.Service) => {
  const outside =
    publicHttp === undefined
      ? outsideInMemory()
      : Layer.merge(outsideInMemory(), Layer.succeed(PublicHttp, publicHttp));
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outside,
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STRIPE_SECRET_KEY: "sk_test_synthetic_public_bulk",
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
};

interface Answer {
  readonly status: number;
  readonly body: any;
}

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const permissions = [
  "social-accounts:read",
  "social-accounts:connect",
  "media:read",
  "media:upload",
  "post:read",
  "post:create",
  "post:schedule",
  "post:update",
  "post:delete",
];

const opened = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic workspace", slug: slugOf(`bulk-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, permissions);

    return { owner, workspaceId, key: { authorization: `Bearer ${key}` } };
  });

const connected = (
  name: string,
  workspaceId: string,
  key: Record<string, string>,
  platform = "mastodon",
) =>
  Effect.gen(function* () {
    const answer = yield* call(
      "POST",
      "/test/connect",
      { ...key, "peal-workspace": workspaceId, origin },
      {
        workspaceId,
        platform,
        platformAccountId: `fake-${name}`,
        handle: `@${name}@fake.invalid`,
      },
    );
    assert.strictEqual(answer.status, 200);
    const id: string = answer.body.socialAccountId;
    yield* until(
      call("GET", `/api/v1/social-accounts/${id}`, key),
      (read) => read.body?.status === "active",
    );

    return id;
  });

describe("bulk CSV import and media ergonomics", () => {
  it.live(
    "dry-runs and executes a CSV bulk import and reports progress",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("bulk-csv");
        const accountId = yield* connected("masto", workspaceId, key, "mastodon");
        const future1 = "2027-06-15T10:00:00Z";
        const future2 = "2027-06-16T10:00:00Z";
        const csv = [
          "text,social_accounts,at",
          `"First CSV post",${accountId},${future1}`,
          `"Second CSV post",${accountId},${future2}`,
        ].join("\n");

        // Dry run checks every row without creating anything
        const dryRun = yield* call(
          "POST",
          "/api/v1/posts/bulk-import",
          { ...key, "idempotency-key": "synthetic-import-1" },
          { csv, dryRun: true },
        );
        assert.strictEqual(dryRun.status, 200, JSON.stringify(dryRun.body));
        assert.strictEqual(dryRun.body.dryRun, true);
        assert.strictEqual(dryRun.body.rows.length, 2);
        assert.strictEqual(dryRun.body.rows[0].status, "checked");
        assert.strictEqual(dryRun.body.rows[0].sendable, true);
        assert.strictEqual(dryRun.body.rows[1].sendable, true);

        // No posts created by dry run
        assert.deepStrictEqual((yield* call("GET", "/api/v1/posts", key)).body.items, []);

        // Execute live import under the same key
        const imported = yield* call(
          "POST",
          "/api/v1/posts/bulk-import",
          { ...key, "idempotency-key": "synthetic-import-1" },
          { csv },
        );
        assert.strictEqual(imported.status, 200, JSON.stringify(imported.body));
        assert.strictEqual(imported.body.dryRun, false);
        assert.strictEqual(imported.body.importId, dryRun.body.importId);
        assert.strictEqual(imported.body.rows, 2);

        // Replaying the same key with a different CSV is refused with 409 ImportKeyReused
        const reused = yield* call(
          "POST",
          "/api/v1/posts/bulk-import",
          { ...key, "idempotency-key": "synthetic-import-1" },
          { csv: `text,social_accounts,at\n"Different",${accountId},${future1}` },
        );
        assert.strictEqual(reused.status, 409);
        assert.strictEqual(reused.body._tag, "ImportKeyReused");

        // Poll import progress until done
        const progress = yield* until(
          call("GET", `/api/v1/posts/bulk-import/${imported.body.importId}`, key),
          (res) => res.status === 200 && res.body?.done === true,
        );
        assert.strictEqual(progress.body.rows, 2);
        assert.strictEqual(progress.body.outcomes.length, 2);
        assert.strictEqual(progress.body.outcomes[0].status, "sent");
        assert.strictEqual(progress.body.outcomes[1].status, "sent");

        // Unknown import id -> 404
        const missing = yield* call("GET", "/api/v1/posts/bulk-import/not-an-import", key);
        assert.strictEqual(missing.status, 404);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "imports inline public media URLs transparently when creating a post and prepares media for platforms",
    () => {
      const fakeHttp: typeof PublicHttp.Service = {
        send: (request) => {
          if (request.url.href === "https://cdn.example.com/pixel.png") {
            return Effect.succeed({
              status: 200,
              headers: { "content-type": "image/png" },
              body: png,
              overflowed: false,
            });
          }
          if (request.url.href === "https://cdn.example.com/doc.pdf") {
            return Effect.succeed({
              status: 200,
              headers: { "content-type": "application/pdf" },
              body: new TextEncoder().encode("%PDF-1.4\n%%EOF\n"),
              overflowed: false,
            });
          }
          return Effect.succeed({
            status: 404,
            headers: {},
            body: new Uint8Array(),
            overflowed: false,
          });
        },
      };
      return Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("inline-media");
        const accountId = yield* connected("masto2", workspaceId, key, "mastodon");

        // Create a scheduled post using inline URLs (both inside `media` and `mediaUrls`)
        const created = yield* call(
          "POST",
          "/api/v1/posts",
          { ...key, "idempotency-key": "synthetic-inline-post" },
          {
            content: {
              parts: [
                {
                  text: "Post with inline URLs",
                  media: ["https://cdn.example.com/pixel.png"],
                  mediaUrls: [
                    { url: "https://cdn.example.com/pixel.png", altText: "A synthetic pixel" },
                  ],
                },
              ],
            },
            targets: [{ socialAccountId: accountId }],
            schedule: { type: "now" },
          },
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        const attached: ReadonlyArray<string> = created.body.content.parts[0].media;
        assert.strictEqual(attached.length, 2);
        assert.isFalse(attached[0]?.startsWith("https://"));
        assert.isFalse(attached[1]?.startsWith("https://"));

        // Retry with same idempotency key returns the same post without re-importing
        const retried = yield* call(
          "POST",
          "/api/v1/posts",
          { ...key, "idempotency-key": "synthetic-inline-post" },
          {
            content: {
              parts: [
                {
                  text: "Post with inline URLs",
                  media: ["https://cdn.example.com/pixel.png"],
                  mediaUrls: [
                    { url: "https://cdn.example.com/pixel.png", altText: "A synthetic pixel" },
                  ],
                },
              ],
            },
            targets: [{ socialAccountId: accountId }],
            schedule: { type: "now" },
          },
        );
        assert.strictEqual(retried.status, 200);
        assert.strictEqual(retried.body.id, created.body.id);

        // Unreachable inline URL fails with structured ImportFailed (422)
        const broken = yield* call("POST", "/api/v1/posts", key, {
          content: { parts: [{ text: "Broken", media: ["https://cdn.example.com/missing.png"] }] },
          targets: [{ socialAccountId: accountId }],
        });
        assert.strictEqual(broken.status, 422);
        assert.strictEqual(broken.body._tag, "ImportFailed");

        // Prepare the imported PNG for X and Mastodon
        const prepared = yield* call("POST", `/api/v1/media/${attached[0]}/prepare`, key, {
          platforms: ["x", "mastodon"],
          waitForProbe: true,
        });
        assert.strictEqual(prepared.status, 200, JSON.stringify(prepared.body));
        assert.strictEqual(prepared.body.ready, true);
        assert.strictEqual(prepared.body.transcodeRequired, false);

        // Import a PDF and prepare for X vs LinkedIn -> X requires transcode/unsupported, LinkedIn ready
        const pdf = yield* call("POST", "/api/v1/media/import", key, {
          url: "https://cdn.example.com/doc.pdf",
        });
        assert.strictEqual(pdf.status, 200, JSON.stringify(pdf.body));
        const pdfPrepared = yield* call("POST", `/api/v1/media/${pdf.body.id}/prepare`, key, {
          platforms: ["x", "linkedin"],
          waitForProbe: true,
        });
        assert.strictEqual(pdfPrepared.status, 200, JSON.stringify(pdfPrepared.body));
        assert.strictEqual(pdfPrepared.body.ready, false);
        assert.strictEqual(pdfPrepared.body.transcodeRequired, true);
        const xPrep = pdfPrepared.body.platforms.find(
          (p: { platform: string }) => p.platform === "x",
        );
        const liPrep = pdfPrepared.body.platforms.find(
          (p: { platform: string }) => p.platform === "linkedin",
        );
        assert.strictEqual(xPrep.ready, false);
        assert.strictEqual(xPrep.transcodeRequired, true);
        assert.strictEqual(liPrep.ready, true);
      }).pipe(Effect.provide(served(fakeHttp)));
    },
    60_000,
  );
});

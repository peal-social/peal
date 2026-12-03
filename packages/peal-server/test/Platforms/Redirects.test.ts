import * as Repo from "@distilled.cloud/bluesky/atproto-repo";
import { listCommentThreads } from "@distilled.cloud/gcp/youtube_v3";
import { getUser } from "@distilled.cloud/meta-business/meta-business";
import { createPosts } from "@distilled.cloud/x/x";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { sessionOf, xrpc } from "../../src/Platforms/Bluesky/Xrpc.ts";
import { google } from "../../src/Platforms/Google/Gcp.ts";
import { graph } from "../../src/Platforms/Meta/Graph.ts";
import { onX } from "../../src/Platforms/X/XApi.ts";
import { fakeHttp, type Handler } from "./fakeServers.ts";
import { googleOrigins } from "./googleFake.ts";

// A redirect is never followed, and each adapter's own reader of a failed
// SDK call reads it as an answer with its status, never as a call that
// was not sent: X, Meta, Google and Bluesky, each through the helper its
// adapters call with. Nothing reaches the address the redirect names.
// Synthetic tokens only.

const elsewhere = "https://elsewhere.test";

/** A platform that answers every request `status` to `elsewhere`, and the address that counts what reaches it. */
const redirecting = (origin: string, status: number) => {
  const reached: Array<string> = [];
  const handler: Handler = () => ({ status, headers: { location: `${elsewhere}/moved` } });
  const http = fakeHttp({
    [origin]: handler,
    [elsewhere]: (request) => {
      reached.push(request.path);
      return { status: 200, body: {} };
    },
  });
  return { http, reached };
};

/** The status a failure was read with, or null when it was not read as an answer. */
const statusOf = (failed: { readonly _tag: string; readonly status?: number }) =>
  failed._tag === "Answered" ? (failed.status ?? null) : null;

describe("a redirect, as each adapter reads it", () => {
  for (const status of [302, 307]) {
    it.effect(`X: a ${status} is answered with its status`, () =>
      Effect.gen(function* () {
        const { http, reached } = redirecting("https://api.x.test", status);
        const failed = yield* createPosts({ text: "synthetic post" }).pipe(
          onX("https://api.x.test", "synthetic-x-token"),
          Effect.flip,
          Effect.provide(http.layer),
        );
        assert.strictEqual(statusOf(failed), status);
        assert.deepStrictEqual(reached, []);
      }),
    );

    it.effect(`Meta: a ${status} is answered with its status`, () =>
      Effect.gen(function* () {
        const { http, reached } = redirecting("https://graph.facebook.test", status);
        const failed = yield* getUser({ user_id: "me", fields: ["id"] }).pipe(
          graph({
            token: "synthetic-meta-token",
            origin: "https://graph.facebook.test",
            proofOf: null,
          }),
          Effect.flip,
          Effect.provide(http.layer),
        );
        assert.strictEqual(statusOf(failed), status);
        assert.deepStrictEqual(reached, []);
      }),
    );

    it.effect(`Google: a ${status} is answered with its status`, () =>
      Effect.gen(function* () {
        const { http, reached } = redirecting(googleOrigins.youtube, status);
        const failed = yield* listCommentThreads({
          part: ["snippet"],
          videoId: "synthetic-video",
        }).pipe(google("synthetic-google-token"), Effect.flip, Effect.provide(http.layer));
        assert.strictEqual(statusOf(failed), status);
        assert.deepStrictEqual(reached, []);
      }),
    );

    it.effect(`Bluesky: a ${status} is answered with its status`, () =>
      Effect.gen(function* () {
        const { http, reached } = redirecting("https://pds.bsky.test", status);
        const failed = yield* Repo.createRecord({
          repo: "did:plc:synthetic",
          collection: "app.bsky.feed.post",
          record: { text: "synthetic post", createdAt: new Date(0).toISOString() },
        }).pipe(
          xrpc(sessionOf("https://pds.bsky.test", "synthetic-bluesky-token")),
          Effect.flip,
          Effect.provide(http.layer),
        );
        assert.strictEqual(statusOf(failed), status);
        assert.deepStrictEqual(reached, []);
      }),
    );
  }
});

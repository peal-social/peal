// Checks the platform connections of a real workspace on staging, and can publish to test accounts.
//
// Usage: PEAL_LIVE_API_KEY=peal_sk_… bun run test:live [--publish]
//
// The key needs `workspace:read`, and `workspace:write` and `workspace:publish` for `--publish`.
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { ConnectorLine } from "./connector-report.ts";
import { reportConnections } from "./connector-report.ts";

/** Fixed, so that this can never publish from a production workspace. */
const API_URL = "https://staging-api.peal.social";

/**
 * The only accounts this may post to: test accounts nobody follows. Other platforms are connected
 * through real brand or personal accounts, so for those it only reads the connection.
 */
const POSTABLE_HANDLES: ReadonlySet<string> = new Set([
  "bluesky:pealsandbox.bsky.social",
  "x:peal_social_sb",
]);

const PUBLISH_ATTEMPTS = 40;

const Usage = Schema.Struct({
  data: Schema.Struct({ workspaceId: Schema.String }),
});

const Providers = Schema.Struct({
  social: Schema.Record(
    Schema.String,
    Schema.Struct({ configured: Schema.Boolean })
  ),
});

const Connections = Schema.NullOr(
  Schema.Struct({
    connections: Schema.Record(
      Schema.String,
      Schema.Struct({
        handle: Schema.String,
        paused: Schema.optionalKey(Schema.Boolean),
        platform: SocialPlatform,
        status: Schema.Literals([
          "active",
          "disconnected",
          "expiringSoon",
          "needsReconnect",
        ]),
      })
    ),
  })
);

const Posts = Schema.Struct({
  posts: Schema.Record(
    Schema.String,
    Schema.Struct({
      status: Schema.String,
      targets: Schema.Array(
        Schema.Struct({
          failureReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
          permalink: Schema.optionalKey(Schema.NullOr(Schema.String)),
        })
      ),
    })
  ),
});

const BlueskyPosts = Schema.Struct({
  posts: Schema.Array(
    Schema.Struct({ record: Schema.Struct({ text: Schema.String }) })
  ),
});

class LiveCheckFailed extends Schema.TaggedError<LiveCheckFailed>()(
  "LiveCheckFailed",
  { reason: Schema.String }
) {
  override get message() {
    return this.reason;
  }
}

const makeApi = Effect.gen(function* makeApi() {
  const key = yield* Config.Redacted("PEAL_LIVE_API_KEY");
  const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const authorize = HttpClientRequest.bearerToken(Redacted.value(key));

  return {
    get: <A>(path: string, schema: Schema.Decoder<A>) =>
      http
        .execute(authorize(HttpClientRequest.get(`${API_URL}${path}`)))
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(schema))),
    post: (path: string, input: Schema.Json) =>
      HttpClientRequest.post(`${API_URL}${path}`).pipe(
        authorize,
        HttpClientRequest.bodyJson({ input }),
        Effect.flatMap((request) => http.execute(request)),
        Effect.asVoid
      ),
    public: <A>(url: string, schema: Schema.Decoder<A>) =>
      http
        .execute(HttpClientRequest.get(url))
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(schema))),
  };
});

type Api = Effect.Success<typeof makeApi>;

/** Reads the post back from Bluesky itself, not from what Peal says about it. */
const confirmOnBluesky = (api: Api, permalink: string, text: string) =>
  Effect.gen(function* confirm() {
    const match = /\/profile\/(?<actor>[^/]+)\/post\/(?<key>[^/]+)$/u.exec(
      permalink
    );

    const { actor, key } = match?.groups ?? {};

    if (actor === undefined || key === undefined) {
      return yield* new LiveCheckFailed({
        reason: `Unexpected Bluesky link: ${permalink}`,
      });
    }

    const { did } = yield* api.public(
      `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${actor}`,
      Schema.Struct({ did: Schema.String })
    );

    const { posts } = yield* api.public(
      `https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(`at://${did}/app.bsky.feed.post/${key}`)}`,
      BlueskyPosts
    );

    if (posts[0]?.record.text !== text) {
      return yield* new LiveCheckFailed({
        reason: `The post at ${permalink} isn't the one Peal sent`,
      });
    }

    return yield* Effect.void;
  });

const publishTo = (
  api: Api,
  workspaceId: string,
  account: { readonly id: string; readonly platform: SocialPlatform }
) =>
  Effect.gen(function* publish() {
    const now = yield* DateTime.now;
    const stamp = DateTime.formatIso(now);
    const postId = `pst_live_${account.platform}_${String(DateTime.toEpochMillis(now))}`;
    const text = `Peal staging check, ${stamp}`;

    yield* api.post("/v1/CreatePost", {
      idempotencyKey: postId,
      parts: [{ mediaIds: [], text }],
      postId,
      targets: [
        {
          platform: account.platform,
          socialAccountId: account.id,
          targetId: `tgt_${postId}`,
        },
      ],
      title: "Staging check",
      workspaceId,
    });
    yield* api.post("/v1/SchedulePost", {
      postId,
      scheduledAt: stamp,
      timeZone: "UTC",
      workspaceId,
    });

    for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
      yield* Effect.sleep("3 seconds");

      const { posts } = yield* api.get(
        `/v1/WorkspacePosts/${workspaceId}`,
        Posts
      );

      const post = posts[postId];
      const target = post?.targets[0];

      if (
        post?.status === "published" &&
        Predicate.isString(target?.permalink)
      ) {
        // X charges for every post it reads, so there the link Peal got back has to do.
        if (account.platform === "bluesky") {
          yield* confirmOnBluesky(api, target.permalink, text);
        }

        return target.permalink;
      }

      if (
        post?.status === "failed" ||
        post?.status === "partialFailure" ||
        post?.status === "unconfirmed"
      ) {
        return yield* new LiveCheckFailed({
          reason: `Publishing ended as ${post.status}: ${target?.failureReason ?? "no reason given"}`,
        });
      }
    }

    return yield* new LiveCheckFailed({
      reason: `Not published after ${String((PUBLISH_ATTEMPTS * 3) / 60)} minutes`,
    });
  });

const reportFailure = Effect.fn(function* reportFailure(failure: {
  readonly message: string;
}) {
  yield* Console.error(`Staging connector check failed: ${failure.message}`);
  process.exitCode = 1;
});

const program = Effect.gen(function* checkLiveConnectors() {
  const api = yield* makeApi;

  const {
    data: { workspaceId },
  } = yield* api.get("/v1/usage", Usage);

  const [providers, view] = yield* Effect.all(
    [
      api.get("/api/oauth/providers", Providers),
      api.get(`/v1/WorkspaceConnections/${workspaceId}`, Connections),
    ],
    { concurrency: 2 }
  );

  const accounts = Object.entries(view?.connections ?? {}).map(
    ([id, connection]) => ({ ...connection, id })
  );

  const configured = new Set(
    Object.entries(providers.social)
      .filter(([, provider]) => provider.configured)
      .map(([platform]) => platform)
  );

  const lines: ConnectorLine[] = [...reportConnections(configured, accounts)];

  if (process.argv.includes("--publish")) {
    const postable = accounts.filter(
      ({ handle, platform, status }) =>
        status !== "disconnected" &&
        POSTABLE_HANDLES.has(`${platform}:${handle.replace(/^@/u, "")}`)
    );

    if (postable.length === 0) {
      return yield* new LiveCheckFailed({
        reason: "No test account to publish to is connected",
      });
    }

    for (const account of postable) {
      lines.push(
        yield* publishTo(api, workspaceId, account).pipe(
          Effect.match({
            onFailure: (error): ConnectorLine => ({
              detail: `could not publish: ${error.message}`,
              platform: account.platform,
              verdict: "fail",
            }),
            onSuccess: (permalink): ConnectorLine => ({
              detail: `published ${permalink}`,
              platform: account.platform,
              verdict: "ok",
            }),
          })
        )
      );
    }
  }

  for (const { detail, platform, verdict } of lines) {
    yield* Console.log(
      `${verdict.toUpperCase().padEnd(5)}${platform}: ${detail}`
    );
  }

  if (lines.some(({ verdict }) => verdict === "fail")) {
    return yield* new LiveCheckFailed({
      reason: "At least one connector is broken",
    });
  }

  return yield* Effect.void;
}).pipe(Effect.catch(reportFailure), Effect.provide(FetchHttpClient.layer));

await Effect.runPromise(program);

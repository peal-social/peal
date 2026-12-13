/**
 * One person's flow against a served server, over HTTP only, as test/Flow
 * proves it in process: sign up, open a workspace, issue a key, connect an
 * social account on the fake platform, upload an image to its signed address,
 * schedule a post with it, see it published once, read the month's usage
 * and the audit log; then the same with the fake platform losing its
 * answer, which must leave the target unconfirmed and send nothing twice;
 * then what the third wave hosted: a published post told once to a webhook
 * (signed), followed by the inbox (a comment the sweep collects answered
 * once), tracked by analytics; an article sent once to the fake site; a
 * boost over its ad account's ceiling refused. A call that runs as the
 * owner's browser runs in an Effect of its own: the Domain protocol takes
 * its HTTP client from where it is called.
 *
 *   PEAL_TEST_ROUTES=on STRIPE_SECRET_KEY=sk_test_synthetic AUTH_REQUIRE_EMAIL_VERIFICATION=false \
 *     bun nx run peal-server:dev
 *   bun packages/peal-server/scripts/flow.ts http://localhost:8787
 *
 * The server must answer the test routes (`PEAL_TEST_ROUTES=on`) and bill
 * (a made-up `STRIPE_SECRET_KEY`) for the usage to count. Exits 1 if a
 * check failed. Synthetic ids and made-up accounts only.
 */
import * as Domain from "@alchemy.run/domain";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Formatter from "effect/Formatter";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Currency } from "peal-domain-ads/Money";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { CalendarMonth, periodId } from "peal-domain-billing/Period/Period.id";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { monthOf } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { hmacSha256 } from "../src/Platforms/PlatformCrypto.ts";
import { asBrowser, issueKey, openWorkspace } from "./accounts.ts";

declare const process: {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  exitCode: number | undefined;
};

const url = process.argv[2] ?? process.env["PEAL_URL"] ?? "http://localhost:8787";

let failures = 0;
const check = <T>(name: string, ok: boolean, detail?: T) =>
  Effect.suspend(() => {
    if (!ok) failures += 1;
    return Console.log(
      `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${Formatter.formatJson(detail)}`}`,
    );
  });

/** A 1×1 PNG, made up. */
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

const JsonText = Schema.fromJsonString(Schema.Json);

const json = <T>(method: "GET" | "POST", path: string, headers: Record<string, string>, body?: T) =>
  Effect.gen(function* () {
    const request = HttpClientRequest.make(method)(`${url}${path}`, {
      headers: { ...headers, "content-type": "application/json" },
    });
    const response = yield* HttpClient.execute(
      body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, body),
    );
    const text = yield* response.text;
    // Read as anything: the checks look into it as they please.
    const read: any = text === "" ? null : yield* Schema.decodeEffect(JsonText)(text);

    return { status: response.status, body: read };
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);

/** Each model's client over its Domain protocol on the server. */
const clients = Layer.mergeAll(
  MediaApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/media`))),
  PublishingApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/publishing`))),
  BillingApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/billing`))),
  AuditLogsApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/audit-logs`))),
).pipe(Layer.provide(FetchHttpClient.layer));

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: done, times: 150 }));

const flow = (name: string, mode: { readonly _tag: "answer" | "lose" }) =>
  Effect.gen(function* () {
    const run = `flow-${name}-${yield* Clock.currentTimeMillis}`;
    const workspaceId = WorkspaceId.make(`ws-${run}`);
    const owner = yield* openWorkspace(url, `owner-${run}`, workspaceId);
    const key = yield* issueKey(url, owner, "Flow", [
      "social-accounts:read",
      "social-accounts:connect",
      "media:read",
      "media:upload",
      "post:read",
      "post:create",
      "post:schedule",
      "post:update",
      "post:publish",
      "billing:read",
      "audit-logs:read",
    ]);
    const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId };

    yield* check(
      `${name}: the fake platform answers as told`,
      (yield* json("POST", "/test/platform", {}, mode)).status === 204,
    );
    const before = (yield* json("GET", "/test/platform", {})).body as {
      calls: number;
      posts: Array<unknown>;
    };
    const connected = yield* json("POST", "/test/connect", headers, {
      workspaceId,
      platform: "mastodon",
      platformAccountId: run,
      handle: `@${run}@fake.invalid`,
    });
    yield* check(
      `${name}: a social account connects on the fake platform`,
      connected.status === 200,
      connected,
    );
    const socialAccountId = SocialAccountId.make(connected.body.socialAccountId);

    return yield* Effect.gen(function* () {
      const media = yield* MediaApi.Client;
      const publishing = yield* PublishingApi.Client;
      const assetId = MediaAssetId.make(`asset-${run}`);
      yield* media.CreateUpload(
        {
          assetId,
          workspaceId,
          contentType: "image/png",
          byteSize: png.byteLength,
          fileName: "synthetic.png",
        },
        { headers },
      );
      const target = yield* media.Target({ assetId }, { headers });
      const request = target._tag === "Single" ? target.request : undefined;
      const upload = yield* HttpClient.execute(
        HttpClientRequest.put(request?.url ?? `${url}/missing`).pipe(
          HttpClientRequest.setHeaders(request?.headers ?? {}),
          HttpClientRequest.bodyUint8Array(png, "image/png"),
        ),
      ).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);
      yield* check(
        `${name}: the image is sent to its signed address`,
        upload.status === 200,
        upload.status,
      );
      yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
      const ready = yield* waitFor(
        media.Details.get(assetId, { headers }),
        (file) => file?.status === "ready",
      );
      yield* check(
        `${name}: the image is probed and ready`,
        ready?.status === "ready" && ready.metadata?.width === 1,
        ready,
      );

      const postId = PostId.make(`post-${run}`);
      const now = yield* DateTime.now;
      const at = DateTime.add(now, { seconds: 2 });
      const sent = yield* publishing.SendPost(
        {
          postId,
          workspaceId,
          content: {
            parts: [{ text: "Hello from a synthetic flow", media: [assetId], delaySeconds: 0 }],
          },
          targets: [{ targetId: PostTargetId.make(`target-${run}`), socialAccountId }],
          when: { _tag: "Instant", at, timeZone: TimeZone.make("Europe/Paris") },
          queueId: null,
          allowDuplicate: false,
        },
        { headers, consistency: "strong" },
      );
      yield* check(`${name}: the post is scheduled`, sent.reply.status === "Scheduled", sent.reply);
      const finished = yield* waitFor(
        publishing.Details.get(postId, { headers }),
        (state) => state?._tag === "Created" && state.status._tag === "Finished",
      );
      yield* Effect.sleep("1500 millis");
      const after = (yield* json("GET", "/test/platform", {})).body as {
        calls: number;
        posts: Array<unknown>;
      };
      const billing = yield* BillingApi.Client;
      const usage = yield* waitFor(
        billing.Usage.get(periodId(workspaceId, CalendarMonth.make(monthOf(at))), { headers }),
        (book) => (book?.meters.posts.used ?? 0) > 0,
      );
      const auditLogs = yield* AuditLogsApi.Client;
      const actions = [
        "socialAccounts.connectAccount",
        "media.createUpload",
        "media.completeUpload",
        "publishing.sendPost",
      ];
      const log = yield* waitFor(auditLogs.List({}, { headers }), (page) =>
        actions.every((action) =>
          page.entries.some((entry) => entry.action === action && entry.result === "success"),
        ),
      );

      return {
        workspaceId,
        headers,
        socialAccountId,
        postId,
        targetId: PostTargetId.make(`target-${run}`),
        finished,
        sent: after.posts.length - before.posts.length,
        calls: after.calls - before.calls,
        postsThisMonth: usage?.meters.posts.used ?? 0,
        audited: actions.filter((action) => log.entries.some((entry) => entry.action === action)),
      };
    }).pipe(Effect.provide(clients));
  });

type Counts = {
  readonly publish: number;
  readonly remove: number;
  readonly edit: number;
  readonly reply: number;
};
const byKind = json("GET", "/test/platform", {}).pipe(
  Effect.map((read) => (read.body as { byKind: Counts }).byKind),
);

type PostDetails = Effect.Success<
  ReturnType<Effect.Success<typeof PublishingApi.Client>["Details"]["get"]>
>;

const resultOf = (state: PostDetails) =>
  state?._tag === "Created" && state.status._tag === "Finished" ? state.status.result : undefined;

// What the third wave hosted: a published post told to a webhook once, signed;
// followed by the inbox, whose comment is answered once; tracked by analytics;
// an article sent once to the fake site; a boost over its ceiling refused.
const wave = Effect.gen(function* () {
  const run = `flow-wave-${yield* Clock.currentTimeMillis}`;
  const workspaceId = WorkspaceId.make(`ws-${run}`);
  const owner = yield* openWorkspace(url, `owner-${run}`, workspaceId);
  const key = yield* issueKey(url, owner, "Wave", [
    "social-accounts:read",
    "social-accounts:connect",
    "post:read",
    "post:create",
    "post:schedule",
    "post:update",
    "post:publish",
    "webhooks:read",
    "webhooks:manage",
    "inbox:read",
    "inbox:reply",
    "analytics:read",
    "ads:read",
    "ads:spend",
  ]);
  const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId };

  const endpoint = yield* json("POST", "/api/webhooks/endpoints", headers, {
    url: "https://receiver.fake.invalid/hooks",
    eventTypes: ["post.published", "post.scheduled", "social_account.connected"],
  });
  yield* check(
    "wave: a webhook endpoint is created, its secret shown once",
    endpoint.status === 201,
    endpoint.status,
  );
  const secret = String(endpoint.body?.secret ?? "");

  const connected = yield* json("POST", "/test/connect", headers, {
    workspaceId,
    platform: "mastodon",
    platformAccountId: run,
    handle: `@${run}@fake.invalid`,
  });
  const socialAccountId = SocialAccountId.make(connected.body.socialAccountId);
  const site = yield* json("POST", "/test/connect", headers, {
    workspaceId,
    platform: "wordpress",
    platformAccountId: `site-${run}`,
    handle: `site-${run}.fake.invalid`,
  });
  yield* check("wave: a website connects on the fake site", site.status === 200, site);
  const siteId = SocialAccountId.make(site.body.socialAccountId);

  const waveClients = Layer.mergeAll(
    PublishingApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/publishing`))),
    InboxApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/inbox`))),
    AnalyticsApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/analytics`))),
    BlogsApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/blogs`))),
    AdsApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/ads`))),
  ).pipe(Layer.provide(FetchHttpClient.layer));
  // The owner's own browser, for what only a person in their session does (allowing an ad account to spend).
  const ownerAds = AdsApi.layerClient.pipe(
    Layer.provide(Domain.protocolHttp(`${url}/rpc/ads`)),
    Layer.provide(asBrowser(owner.headers)),
  );

  const postId = PostId.make(`post-${run}`);
  const targetId = PostTargetId.make(`target-${run}`);
  const platformPostId = yield* Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const now = yield* DateTime.now;
    yield* publishing.SendPost(
      {
        postId,
        workspaceId,
        content: { parts: [{ text: "Hello from the third wave", media: [], delaySeconds: 0 }] },
        targets: [{ targetId, socialAccountId }],
        when: {
          _tag: "Instant",
          at: DateTime.add(now, { seconds: 1 }),
          timeZone: TimeZone.make("UTC"),
        },
        queueId: null,
        allowDuplicate: false,
      },
      { headers, consistency: "strong" },
    );
    const finished = yield* waitFor(
      publishing.Details.get(postId, { headers }),
      (state) => state?._tag === "Created" && state.status._tag === "Finished",
    );
    const target = finished?._tag === "Created" ? finished.targets[0] : undefined;
    yield* check(
      "wave: the post is published",
      target?.status._tag === "Published",
      target?.status,
    );

    return target?.status._tag === "Published" ? (target.status.platformPostId ?? "") : "";
  }).pipe(Effect.provide(waveClients));

  // The endpoint got `post.published` once, signed with its secret.
  const receivedOf = json("GET", "/test/receivers", {}).pipe(
    Effect.map((read) =>
      (
        read.body as {
          received: Array<{ headers: Record<string, string>; body: string }>;
        }
      ).received.filter(
        (each) => each.body.includes(postId) && each.body.includes('"post.published"'),
      ),
    ),
  );
  for (let attempt = 0; attempt < 100 && (yield* receivedOf).length === 0; attempt++)
    yield* Effect.sleep("100 millis");
  yield* Effect.sleep("1 second");
  const delivered = yield* receivedOf;
  yield* check(
    "wave: the webhook received post.published once",
    delivered.length === 1 && delivered[0]!.body.includes("post.published"),
    delivered.length,
  );
  // What the models tell each other, told once each: the social account connected, the post scheduled.
  const all = (
    (yield* json("GET", "/test/receivers", {})).body as { received: Array<{ body: string }> }
  ).received;
  const toldOnce = (type: string, id: string) =>
    all.filter((each) => each.body.includes(`"${type}"`) && each.body.includes(id)).length === 1;
  yield* check(
    "wave: the webhook heard the social account connected, once",
    toldOnce("social_account.connected", socialAccountId),
  );
  yield* check(
    "wave: the webhook heard the post scheduled, once",
    toldOnce("post.scheduled", postId),
  );
  const signature = delivered[0];
  let mac = "";
  if (signature !== undefined) {
    const digest = yield* hmacSha256(
      Result.getOrElse(
        Base64.decodeLenient(secret.replace(/^whsec_/u, "")),
        () => new Uint8Array(),
      ),
      `${signature.headers["webhook-id"]}.${signature.headers["webhook-timestamp"]}.${signature.body}`,
    );
    mac = Base64.encode(digest);
  }
  yield* check(
    "wave: the delivery is signed with the endpoint's secret",
    (signature?.headers["webhook-signature"] ?? "").split(" ").includes(`v1,${mac}`),
  );

  const checks = yield* Effect.gen(function* () {
    const inbox = yield* InboxApi.Client;
    const threadId = ThreadId.make(targetId);
    const followed = yield* waitFor(inbox.Threads({}, { headers }), (page) =>
      page.entries.some((row) => row.threadId === threadId),
    );
    yield* json(
      "POST",
      "/test/inbox/comments",
      {},
      { platformPostId, platformCommentId: `comment-${run}`, text: "A synthetic question" },
    );
    yield* json("POST", "/test/jobs/inboxComments", {});
    const comments = yield* waitFor(
      inbox.Comments({ threadId }, { headers }),
      (page) => page.entries.length === 1,
    );
    const commentId = comments.entries[0]?.commentId;
    if (commentId !== undefined)
      yield* inbox.ReplyToComment({ commentId, text: `A synthetic answer ${run}` }, { headers });
    const replies = json("GET", "/test/inbox", {}).pipe(
      Effect.map(
        (read) =>
          (
            read.body as {
              sent: Array<{ kind: string; text: string }>;
            }
          ).sent.filter(
            (each) => each.kind === "reply" && each.text === `A synthetic answer ${run}`,
          ).length,
      ),
    );
    yield* waitFor(replies, (n) => n >= 1);
    yield* Effect.sleep("1 second");
    const answered = yield* replies;

    const analytics = yield* AnalyticsApi.Client;
    const now = yield* DateTime.now;
    const today = calendarDayOf(now);
    const tracked = yield* waitFor(
      analytics.Posts({ from: today, to: today }, { headers }),
      (page) => page.posts.some((row) => row.targetId === targetId),
    );

    const blogs = yield* BlogsApi.Client;
    const articleId = ArticleId.make(`article-${run}`);
    yield* blogs.CreateArticle(
      {
        articleId,
        workspaceId,
        socialAccountId: siteId,
        content: {
          title: `A synthetic article ${run}`,
          body: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "A synthetic body." }] },
            ],
          },
          excerpt: null,
          tags: [],
          categories: [],
          coverId: null,
          siteStatus: "publish",
        },
      },
      { headers, consistency: "strong" },
    );
    yield* blogs.ScheduleArticle(
      { articleId, when: { _tag: "Now", timeZone: TimeZone.make("UTC") } },
      { headers, consistency: "strong" },
    );
    yield* waitFor(
      blogs.Details.get(articleId, { headers }),
      (state) => state?._tag === "Created" && state.status._tag === "Published",
    );
    const onSite = (
      (yield* json("GET", "/test/site", {})).body as {
        posts: Array<{ title: string }>;
      }
    ).posts.filter((each) => each.title === `A synthetic article ${run}`).length;

    const currentMillis = yield* Clock.currentTimeMillis;
    const account = String(currentMillis).slice(-9);
    const signedIn = yield* json("POST", "/test/ads/connect", headers, {
      workspaceId,
      userId: owner.userId,
      account,
    });
    const adAccountId = AdAccountId.make(String(signedIn.body?.adAccountId ?? ""));
    const eur = Currency.make("EUR");
    // Allowed by the owner in their own browser, apart from the key's clients.
    const allowed = yield* Effect.flatMap(AdsApi.Client, (owned) =>
      owned.AllowSpending(
        { adAccountId, ceiling: { amount: 1000, currency: eur } },
        { consistency: "strong" },
      ),
    ).pipe(
      Effect.as("allowed"),
      Effect.catch((error) =>
        Effect.succeed(
          String(
            (
              error as {
                readonly _tag?: string;
              }
            )._tag,
          ),
        ),
      ),
      Effect.provide(ownerAds),
    );
    yield* check(
      "wave: the owner allows the ad account to spend, in person",
      allowed === "allowed",
      allowed,
    );
    const ads = yield* AdsApi.Client;
    const boostNow = yield* DateTime.now;
    const refused = yield* ads
      .RequestBoost(
        {
          boostId: BoostId.make(`boost-${run}`),
          adAccountId,
          postId,
          targetId,
          budget: { _tag: "Lifetime", amount: 2_000 },
          currency: eur,
          startsAt: null,
          endsAt: DateTime.add(boostNow, { days: 3 }),
          targeting: { countries: ["CA"], ageMin: 18, ageMax: 65 },
          specialAdCategory: "none",
          beneficiary: null,
          payer: null,
        },
        { headers },
      )
      .pipe(
        Effect.as("accepted"),
        Effect.catch((error) => Effect.succeed(String((error as { readonly _tag?: string })._tag))),
      );

    return {
      followed: followed.entries.length > 0,
      answered,
      tracked: tracked.posts.length > 0,
      onSite,
      refused,
    };
  }).pipe(Effect.provide(waveClients));
  yield* check("wave: the inbox follows the published post", checks.followed);
  yield* check(
    "wave: the comment the sweep collected is answered once",
    checks.answered === 1,
    checks.answered,
  );
  yield* check("wave: analytics tracks the post", checks.tracked);
  yield* check("wave: the article reached the fake site once", checks.onSite === 1, checks.onSite);
  yield* check(
    "wave: a boost over its ad account's ceiling is refused",
    checks.refused === "CeilingExceeded",
    checks.refused,
  );
});

Effect.gen(function* () {
  const answered = yield* flow("answers", { _tag: "answer" });
  yield* check(
    "answers: the post is published",
    resultOf(answered.finished) === "published",
    answered.finished,
  );
  yield* check(
    "answers: the platform was sent it once",
    answered.sent === 1 && answered.calls === 1,
    answered,
  );
  yield* check(
    "answers: the month's usage shows one post",
    answered.postsThisMonth === 1,
    answered.postsThisMonth,
  );
  yield* check(
    "answers: the audit log shows each command",
    answered.audited.length === 4,
    answered.audited,
  );

  // The published post, edited then deleted on the platform: one call each.
  const beforeChanges = yield* byKind;
  const changed = yield* Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const { headers, postId, targetId, workspaceId } = answered;
    yield* publishing.EditTarget(
      { postId, workspaceId, targetId, part: 0, text: "Hello again, edited" },
      { headers, consistency: "strong" },
    );
    const targetOf = publishing.Details.get(postId, { headers }).pipe(
      Effect.map((state) => (state?._tag === "Created" ? state.targets[0] : undefined)),
    );
    const edited = yield* waitFor(targetOf, (target) => target?.editedAt !== undefined);
    yield* publishing.UnpublishTarget({ postId, targetId }, { headers, consistency: "strong" });
    const removed = yield* waitFor(targetOf, (target) => target?.removedAt !== undefined);

    return { edited: edited?.editedAt !== undefined, removed: removed?.removedAt !== undefined };
  }).pipe(Effect.provide(clients));
  const afterChanges = yield* byKind;
  yield* check("answers: the post is edited on the platform", changed.edited, changed);
  yield* check("answers: the post is deleted from the platform", changed.removed, changed);
  yield* check(
    "answers: one edit and one deletion reached the platform",
    afterChanges.edit - beforeChanges.edit === 1 &&
      afterChanges.remove - beforeChanges.remove === 1,
    { beforeChanges, afterChanges },
  );

  // A queue: posts sent to its next free time take one time each, a day apart.
  const queued = yield* Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const { headers, socialAccountId, workspaceId } = answered;
    const queueId = QueueId.make(`queue-${yield* Clock.currentTimeMillis}`);
    const days = [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ] as const;
    yield* publishing.CreateQueue(
      {
        queueId,
        workspaceId,
        isDefault: false,
        name: "Every day",
        week: days.map((day) => ({ day, time: { hour: 9, minute: 0 } })),
        timeZone: TimeZone.make("UTC"),
        socialAccountIds: [socialAccountId],
      },
      { headers, consistency: "strong" },
    );
    const times: Array<number> = [];
    for (const n of [1, 2]) {
      const postId = PostId.make(`post-queued-${n}-${queueId}`);
      yield* publishing.SendPost(
        {
          postId,
          workspaceId,
          content: { parts: [{ text: `Queued ${n}`, media: [], delaySeconds: 0 }] },
          targets: [
            { targetId: PostTargetId.make(`target-queued-${n}-${queueId}`), socialAccountId },
          ],
          when: { _tag: "NextSlot" },
          queueId,
          allowDuplicate: false,
        },
        { headers, consistency: "strong" },
      );
      const state = yield* waitFor(
        publishing.Details.get(postId, { headers }),
        (post) => post?._tag === "Created" && post.status._tag === "Scheduled",
      );
      if (state?._tag === "Created" && state.status._tag === "Scheduled")
        times.push(DateTime.toEpochMillis(state.status.schedule.at));
    }

    return times;
  }).pipe(Effect.provide(clients));
  yield* check(
    "queue: two posts take the queue's next two free times, a day apart",
    queued.length === 2 && queued[1]! - queued[0]! === 86_400_000,
    queued,
  );

  const lost = yield* flow("loses", { _tag: "lose" });
  yield* check(
    "loses: the target ends unconfirmed",
    resultOf(lost.finished) === "unconfirmed",
    lost.finished,
  );
  yield* check("loses: nothing is sent twice", lost.sent === 1 && lost.calls === 1, lost);

  yield* json("POST", "/test/platform", {}, { _tag: "answer" });

  yield* wave;

  yield* Console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  if (failures !== 0) process.exitCode = 1;
}).pipe(Effect.provide(FetchHttpClient.layer), NodeRuntime.runMain);

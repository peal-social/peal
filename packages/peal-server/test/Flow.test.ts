import * as Domain from "@alchemy.run/domain";
import { Memory } from "@alchemy.run/better-auth/Memory";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { CalendarMonth, periodId } from "peal-domain-billing/Period/Period.id";
import { keyOf as keyOfFile } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { monthOf } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { type FakeMode, FakePlatform } from "../src/SocialAccounts/FakePlatform.ts";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { DrizzleStores } from "../src/DrizzleStores.ts";
import { servePeal } from "../src/Http.ts";
import { MemoryFiles } from "../src/Media/MemoryBucket.ts";
import { MemoryStores, hostPeal } from "../src/PealLive.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { browser, origin, secretOf, signUp } from "./accounts.ts";
import { databaseMissing, databaseUrl } from "./stores/support.ts";
import { ports } from "./support.ts";

// One person's whole flow, through the server's own routes and its
// in-process clients with the person's API key: sign up, create a
// workspace, issue a key, connect a social account on the fake platform, upload
// an image, schedule a post with it, see it published once, its month's
// usage and the audit log. Synthetic ids and text only.

/** A 1×1 PNG: what the probe reads the size of. */
const png = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

/** The server's settings for these tests: it bills (a made-up key), and its test routes answer. */
const settingsOf = (billing: boolean) =>
  ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    ...(billing ? { STRIPE_SECRET_KEY: "sk_test_synthetic_flow" } : {}),
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    INDEX_DATABASE_URL: databaseUrl === "" ? "postgres://unused" : databaseUrl,
  }),
  );

const stores = {
  memory: MemoryStores,
  postgres: DrizzleStores,
} as const;

const served = (where: keyof typeof stores, billing = true) => {
  const host = hostPeal(
    Domain.InMemory,
    stores[where],
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(settingsOf(billing)),
  );
};

const Connected = Schema.Struct({ socialAccountId: SocialAccountId });

/** Calls a test route with the headers given, and reads its JSON answer. */
const post = (path: string, headers: Record<string, string>, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(HttpClientRequest.setHeaders(headers), HttpClientRequest.bodyJsonUnsafe(body)),
  ).pipe(Effect.orDie);

/** A person, their workspace, and an API key that does what the flow needs, sent as a script would. */
const opened = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic workspace", slug: Slug.make(`flow-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, [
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
    return { workspaceId, headers: { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin } };
  });

/**
 * Up to a published post: the social account connected and admitted, the image
 * stored and probed, the post sent with the fake platform answering as
 * `mode` says, and the post finished.
 */
const publishOnce = (name: string, mode: FakeMode) =>
  Effect.gen(function* () {
    const { workspaceId, headers } = yield* opened(name);
    const fake = yield* FakePlatform;
    yield* fake.set(mode);

    // Connect a social account on the fake platform: billing finds it a place.
    const answer = yield* post("/test/connect", headers, {
      workspaceId,
      platform: "mastodon",
      platformAccountId: `fake-${name}`,
      handle: `@${name}@fake.invalid`,
    });
    assert.strictEqual(answer.status, 200);
    const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(yield* answer.json).pipe(Effect.orDie);
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    yield* waitFor(socialAccounts.Access.get(socialAccountId), (access) => access?._tag === "Connected");

    // Upload an image: declare it, send its bytes where the bucket takes them, complete it.
    const media = yield* MediaApi.Client;
    const assetId = MediaAssetId.make(`asset-${name}`);
    yield* media.CreateUpload(
      { assetId, workspaceId, contentType: "image/png", byteSize: png.byteLength, fileName: "synthetic.png" },
      { headers },
    );
    yield* (yield* MemoryFiles).put(keyOfFile(workspaceId, assetId, "image/png"), { bytes: png, contentType: "image/png" });
    yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
    const ready = yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.status === "ready");
    assert.deepStrictEqual([ready?.metadata?.width, ready?.metadata?.height], [1, 1]);

    // Schedule a post with it, two seconds from now.
    const publishing = yield* PublishingApi.Client;
    const postId = PostId.make(`post-${name}`);
    const at = DateTime.add(yield* DateTime.now, { seconds: 2 });
    const sent = yield* publishing.SendPost(
      {
        postId,
        workspaceId,
        content: { parts: [{ text: "Hello from a synthetic flow", media: [assetId], delaySeconds: 0 }] },
        targets: [{ targetId: PostTargetId.make(`target-${name}`), socialAccountId }],
        when: { _tag: "Instant", at, timeZone: TimeZone.make("Europe/Paris") },
        queueId: null,
        allowDuplicate: false,
      },
      { headers, consistency: "strong" },
    );
    assert.strictEqual(sent.reply.status, "Scheduled");
    // The post holds its file while it is on its way.
    yield* waitFor(media.Details.get(assetId, { headers }), (file) => (file?.holders.length ?? 0) === 1);

    const finished = yield* waitFor(
      publishing.Details.get(postId, { headers }),
      (state) => state?._tag === "Created" && state.status._tag === "Finished",
    );
    return { workspaceId, headers, postId, targetId: PostTargetId.make(`target-${name}`), assetId, finished, month: monthOf(at), fake, media, publishing };
  });

/** Reads until `done` holds, every 50 ms for up to 15 seconds; fails when it never does. */
const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const statusOf = (state: unknown) =>
  (state as { readonly status?: { readonly _tag: string; readonly result?: string } }).status;

for (const where of ["memory", "postgres"] as const) {
  const available = where === "memory" || databaseUrl !== "";
  describe.skipIf(!available)(`one flow: ${where}${available ? "" : ` (${databaseMissing})`}`, () => {
    it.live(
      "a post scheduled with an image goes out once, counts one post in its month, and every command is in the audit log",
      () =>
        Effect.gen(function* () {
          const { workspaceId, headers, postId, finished, month, fake, media, assetId } = yield* publishOnce(
            `${where}-answers`,
            { _tag: "answer" },
          );
          assert.deepStrictEqual(statusOf(finished)?.result, "published");
          const posts = yield* fake.posts;
          assert.strictEqual(posts.length, 1);
          assert.strictEqual(yield* fake.calls, 1);
          assert.deepStrictEqual(posts[0]?.media, [assetId]);

          // Once it went out, it lets its file go.
          yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.holders.length === 0);

          // The month's usage: one post.
          const billing = yield* BillingApi.Client;
          const usage = yield* waitFor(
            billing.Usage.get(periodId(workspaceId, CalendarMonth.make(month)), { headers }),
            (book) => (book?.meters.posts.used ?? 0) > 0,
          );
          assert.strictEqual(usage?.meters.posts.used, 1);

          // The post is listed, finished.
          const publishing = yield* PublishingApi.Client;
          const listed = yield* waitFor(publishing.List({}, { headers }), (page) =>
            page.entries.some((row) => row.postId === postId && row.status === "finished"),
          );
          assert.strictEqual(listed.entries.find((row) => row.postId === postId)?.result, "published");

          // Every command the key sent, in the audit log.
          const auditLogs = yield* AuditLogsApi.Client;
          const actions = [
            "socialAccounts.connectAccount",
            "media.createUpload",
            "media.completeUpload",
            "publishing.sendPost",
          ];
          const log = yield* waitFor(auditLogs.List({}, { headers }), (page) =>
            actions.every((action) => page.entries.some((entry) => entry.action === action)),
          );
          for (const action of actions) {
            assert.deepInclude(
              log.entries.find((entry) => entry.action === action),
              { action, result: "success", workspaceId },
              action,
            );
          }
        }).pipe(Effect.provide(served(where))),
      60_000,
    );

    it.live(
      "a platform that loses its answer leaves the target unconfirmed, and nothing is sent twice",
      () =>
        Effect.gen(function* () {
          const { finished, fake } = yield* publishOnce(`${where}-loses`, { _tag: "lose" });
          assert.deepStrictEqual(statusOf(finished)?.result, "unconfirmed");
          const state = finished as { readonly targets: ReadonlyArray<{ readonly status: { readonly _tag: string } }> };
          assert.strictEqual(state.targets[0]?.status._tag, "Unconfirmed");
          // The platform took it once, and is never asked again.
          yield* Effect.sleep("1500 millis");
          assert.strictEqual((yield* fake.posts).length, 1);
          assert.strictEqual(yield* fake.calls, 1);
        }).pipe(Effect.provide(served(where))),
      60_000,
    );
  });
}

/** Connects a social account of `platform` on the fake platform for the key's workspace, and says how billing answered. */
const connect = (workspaceId: WorkspaceId, headers: Record<string, string>, platformAccountId: string, platform = "mastodon") =>
  Effect.gen(function* () {
    const answer = yield* post("/test/connect", headers, { workspaceId, platform, platformAccountId, handle: `@${platformAccountId}` });
    const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(yield* answer.json).pipe(Effect.orDie);
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const access = yield* waitFor(socialAccounts.Access.get(socialAccountId), (state) => state?._tag === "Connected" || state?._tag === "Gone");
    return { socialAccountId, admitted: access?._tag === "Connected" };
  });

describe("what the models ask of each other", () => {
  it.live(
    "billing finds a place for the free tier's two social accounts and refuses a third; X needs a paying plan",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("places");
        assert.isTrue((yield* connect(workspaceId, headers, "places-1")).admitted);
        assert.isTrue((yield* connect(workspaceId, headers, "places-2")).admitted);
        assert.isFalse((yield* connect(workspaceId, headers, "places-3")).admitted);
        const { workspaceId: other, headers: otherHeaders } = yield* opened("x-free");
        assert.isFalse((yield* connect(other, otherHeaders, "x-free-1", "x")).admitted);
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );

  it.live(
    "a server that does not bill connects any number of social accounts and counts no post",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("unbilled");
        for (const n of [1, 2, 3]) assert.isTrue((yield* connect(workspaceId, headers, `unbilled-${n}`)).admitted);
        const { socialAccountId } = yield* connect(workspaceId, headers, "unbilled-1");
        const publishing = yield* PublishingApi.Client;
        const at = yield* DateTime.now;
        const sent = yield* publishing.SendPost(
          {
            postId: PostId.make("post-unbilled"),
            workspaceId,
            content: { parts: [{ text: "Synthetic", media: [], delaySeconds: 0 }] },
            targets: [{ targetId: PostTargetId.make("target-unbilled"), socialAccountId }],
            when: { _tag: "Now", timeZone: TimeZone.make("UTC") },
            queueId: null,
            allowDuplicate: false,
          },
          { headers, consistency: "strong" },
        );
        assert.notStrictEqual(sent.reply.status, "Draft");
        const billing = yield* BillingApi.Client;
        const book = yield* billing.Usage.get(periodId(workspaceId, CalendarMonth.make(monthOf(at))), { headers });
        assert.strictEqual(book?.meters.posts.used ?? 0, 0);
      }).pipe(Effect.provide(served("memory", false))),
    60_000,
  );

  it.live(
    "a social account disconnected before its post's time is refused by Peal before any platform is called",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("leaves");
        const { socialAccountId } = yield* connect(workspaceId, headers, "leaves-1");
        const publishing = yield* PublishingApi.Client;
        const postId = PostId.make("post-leaves");
        yield* publishing.SendPost(
          {
            postId,
            workspaceId,
            content: { parts: [{ text: "Synthetic", media: [], delaySeconds: 0 }] },
            targets: [{ targetId: PostTargetId.make("target-leaves"), socialAccountId }],
            when: { _tag: "Instant", at: DateTime.add(yield* DateTime.now, { seconds: 2 }), timeZone: TimeZone.make("UTC") },
            queueId: null,
            allowDuplicate: false,
          },
          { headers, consistency: "strong" },
        );
        const socialAccounts = yield* SocialAccountsApi.Client;
        yield* socialAccounts.DisconnectAccount({ accountId: socialAccountId }, { headers, consistency: "strong" });
        const finished = yield* waitFor(
          publishing.Details.get(postId, { headers }),
          (state) => state?._tag === "Created" && state.status._tag === "Finished",
        );
        const target = (finished as { readonly targets: ReadonlyArray<{ readonly status: { readonly _tag: string; readonly reason?: string } }> })
          .targets[0];
        assert.deepInclude(target?.status, { _tag: "Failed", reason: "socialAccountDisconnected" });
        assert.strictEqual(yield* (yield* FakePlatform).calls, 0);
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );
});

/** A target's live change as the post's details show it. */
const changeOf = (state: unknown) =>
  (state as { readonly targets?: ReadonlyArray<{ readonly change?: { readonly status: string; readonly calls: ReadonlyArray<unknown> }; readonly removedAt?: unknown; readonly editedAt?: unknown }> })
    .targets?.[0];

describe("queues and live changes", () => {
  it.live(
    "a post sent with NextSlot takes the queue's next free time, and the next post the time after",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("queue");
        const { socialAccountId } = yield* connect(workspaceId, headers, "queue-1");
        const publishing = yield* PublishingApi.Client;
        const queueId = QueueId.make("queue-daily");
        const every = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
        yield* publishing.CreateQueue(
          {
            queueId,
            workspaceId,
            isDefault: false,
            name: "Every day",
            week: every.map((day) => ({ day, time: { hour: 9, minute: 0 } })),
            timeZone: TimeZone.make("UTC"),
            socialAccountIds: [socialAccountId],
          },
          { headers, consistency: "strong" },
        );
        const send = (n: number) =>
          publishing.SendPost(
            {
              postId: PostId.make(`post-queued-${n}`),
              workspaceId,
              content: { parts: [{ text: `Queued ${n}`, media: [], delaySeconds: 0 }] },
              targets: [{ targetId: PostTargetId.make(`target-queued-${n}`), socialAccountId }],
              when: { _tag: "NextSlot" },
              queueId,
              allowDuplicate: false,
            },
            { headers, consistency: "strong" },
          );
        yield* send(1);
        yield* send(2);
        const timeOf = (n: number) =>
          publishing.Details.get(PostId.make(`post-queued-${n}`), { headers }).pipe(
            Effect.map((state) =>
              state?._tag === "Created" && state.status._tag === "Scheduled" ? state.status.schedule.at : undefined,
            ),
          );
        const first = yield* waitFor(timeOf(1), (at) => at !== undefined);
        const second = yield* waitFor(timeOf(2), (at) => at !== undefined);
        const now = yield* DateTime.now;
        assert.isTrue(first !== undefined && DateTime.isGreaterThan(first, now));
        assert.strictEqual(DateTime.getPartUtc(first!, "hour"), 9);
        assert.strictEqual(DateTime.toEpochMillis(second!) - DateTime.toEpochMillis(first!), 24 * 60 * 60 * 1000);
        const timetable = yield* waitFor(publishing.Timetable.get(queueId, { headers }), (queue) => queue?._tag === "Kept" && queue.held.length === 2);
        assert.strictEqual(timetable?._tag === "Kept" ? timetable.held.length : 0, 2);
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );

  it.live(
    "a published post is edited, then unpublished, on the platform: once each",
    () =>
      Effect.gen(function* () {
        const { headers, postId, targetId, publishing, fake, workspaceId } = yield* publishOnce("changes", { _tag: "answer" });
        yield* publishing.EditTarget(
          { postId, workspaceId, targetId, part: 0, text: "Hello again, edited" },
          { headers, consistency: "strong" },
        );
        const edited = yield* waitFor(publishing.Details.get(postId, { headers }), (state) => changeOf(state)?.editedAt !== undefined);
        assert.strictEqual(changeOf(edited)?.change?.status, "done");
        yield* publishing.UnpublishTarget({ postId, targetId }, { headers, consistency: "strong" });
        const removed = yield* waitFor(publishing.Details.get(postId, { headers }), (state) => changeOf(state)?.removedAt !== undefined);
        assert.strictEqual(changeOf(removed)?.change?.status, "done");
        const post = (yield* fake.posts)[0];
        assert.deepInclude(post, { text: "Hello again, edited", edits: 1, removed: true });
        assert.deepStrictEqual(yield* fake.callsByKind, { publish: 1, remove: 1, edit: 1, reply: 0 });
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );

  it.live(
    "an edit whose answer is lost leaves the change unconfirmed, and nothing is sent twice",
    () =>
      Effect.gen(function* () {
        const { headers, postId, targetId, publishing, fake, workspaceId } = yield* publishOnce("lost-edit", { _tag: "answer" });
        yield* fake.set({ _tag: "lose" });
        yield* publishing.EditTarget(
          { postId, workspaceId, targetId, part: 0, text: "An edit whose answer is lost" },
          { headers, consistency: "strong" },
        );
        // The call ends unanswered: the change waits to try again, a minute on.
        const pending = yield* waitFor(publishing.Details.get(postId, { headers }), (state) => {
          const target = changeOf(state);
          return target?.change?.status === "pending" && target.change.calls.length === 1 && JSON.stringify(target.change.calls[0]).includes("unansweredAfterSending");
        });
        assert.strictEqual(changeOf(pending)?.editedAt, undefined);
        yield* Effect.sleep("1500 millis");
        assert.strictEqual((yield* fake.callsByKind).edit, 1);
        assert.strictEqual((yield* fake.posts)[0]?.edits, 1);
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );
});

/**
 * One person's flow against a served server, over HTTP only, as test/Flow
 * proves it in process: sign up, open a workspace, issue a key, connect an
 * social account on the fake platform, upload an image to its signed address,
 * schedule a post with it, see it published once, read the month's usage
 * and the audit log; then the same with the fake platform losing its
 * answer, which must leave the target unconfirmed and send nothing twice.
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
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { CalendarMonth, periodId } from "peal-domain-billing/Period/Period.id";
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
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { issueKey, openWorkspace } from "./accounts.ts";

declare const process: {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  exit(code: number): never;
};

const url = process.argv[2] ?? process.env["PEAL_URL"] ?? "http://localhost:8787";

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(detail)}`}`);
  if (!ok) failures += 1;
};

/** A 1×1 PNG, made up. */
const png = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
  (char) => char.charCodeAt(0),
);

const json = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
  const response = await fetch(`${url}${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? null : JSON.parse(text) };
};

/** Each model's client over its Domain protocol on the server. */
const clients = Layer.mergeAll(
  MediaApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/media`))),
  PublishingApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/publishing`))),
  BillingApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/billing`))),
  AuditLogsApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${url}/rpc/audit-logs`))),
).pipe(Layer.provide(FetchHttpClient.layer));

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: done, times: 150 }));

const flow = async (name: string, mode: unknown) => {
  const run = `flow-${name}-${Date.now()}`;
  const workspaceId = WorkspaceId.make(`ws-${run}`);
  const owner = await openWorkspace(url, `owner-${run}`, workspaceId);
  const key = await issueKey(url, owner, "Flow", [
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

  check(`${name}: the fake platform answers as told`, (await json("POST", "/test/platform", {}, mode)).status === 204);
  const before = (await json("GET", "/test/platform", {})).body as { calls: number; posts: Array<unknown> };
  const connected = await json("POST", "/test/connect", headers, {
    workspaceId,
    platform: "mastodon",
    platformAccountId: run,
    handle: `@${run}@fake.invalid`,
  });
  check(`${name}: a social account connects on the fake platform`, connected.status === 200, connected);
  const socialAccountId = SocialAccountId.make(connected.body.socialAccountId);

  return Effect.runPromise(
    Effect.gen(function* () {
      const media = yield* MediaApi.Client;
      const publishing = yield* PublishingApi.Client;
      const assetId = MediaAssetId.make(`asset-${run}`);
      yield* media.CreateUpload(
        { assetId, workspaceId, contentType: "image/png", byteSize: png.byteLength, fileName: "synthetic.png" },
        { headers },
      );
      const target = yield* media.Target({ assetId }, { headers });
      const request = target._tag === "Single" ? target.request : undefined;
      const upload = yield* Effect.promise(() =>
        fetch(request?.url ?? `${url}/missing`, { method: "PUT", headers: request?.headers ?? {}, body: png }),
      );
      check(`${name}: the image is sent to its signed address`, upload.status === 200, upload.status);
      yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
      const ready = yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.status === "ready");
      check(`${name}: the image is probed and ready`, ready?.status === "ready" && ready.metadata?.width === 1, ready);

      const postId = PostId.make(`post-${run}`);
      const at = DateTime.add(yield* DateTime.now, { seconds: 2 });
      const sent = yield* publishing.SendPost(
        {
          postId,
          workspaceId,
          content: { parts: [{ text: "Hello from a synthetic flow", media: [assetId], delaySeconds: 0 }] },
          targets: [{ targetId: PostTargetId.make(`target-${run}`), socialAccountId }],
          when: { _tag: "Instant", at, timeZone: TimeZone.make("Europe/Paris") },
          queueId: null,
          allowDuplicate: false,
        },
        { headers, consistency: "strong" },
      );
      check(`${name}: the post is scheduled`, sent.reply.status === "Scheduled", sent.reply);
      const finished = yield* waitFor(
        publishing.Details.get(postId, { headers }),
        (state) => state?._tag === "Created" && state.status._tag === "Finished",
      );
      yield* Effect.sleep("1500 millis");
      const after = (yield* Effect.promise(() => json("GET", "/test/platform", {}))).body as {
        calls: number;
        posts: Array<unknown>;
      };
      const billing = yield* BillingApi.Client;
      const usage = yield* waitFor(
        billing.Usage.get(periodId(workspaceId, CalendarMonth.make(monthOf(at))), { headers }),
        (book) => (book?.meters.posts.used ?? 0) > 0,
      );
      const auditLogs = yield* AuditLogsApi.Client;
      const actions = ["socialAccounts.connectAccount", "media.createUpload", "media.completeUpload", "publishing.sendPost"];
      const log = yield* waitFor(auditLogs.List({}, { headers }), (page) =>
        actions.every((action) => page.entries.some((entry) => entry.action === action && entry.result === "success")),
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
    }).pipe(Effect.provide(clients)),
  );
};

const resultOf = (state: unknown) => (state as { status?: { result?: string } } | null)?.status?.result;

const answered = await flow("answers", { _tag: "answer" });
check("answers: the post is published", resultOf(answered.finished) === "published", answered.finished);
check("answers: the platform was sent it once", answered.sent === 1 && answered.calls === 1, answered);
check("answers: the month's usage shows one post", answered.postsThisMonth === 1, answered.postsThisMonth);
check("answers: the audit log shows each command", answered.audited.length === 4, answered.audited);

type Counts = { readonly publish: number; readonly remove: number; readonly edit: number; readonly reply: number };
const byKind = async () => ((await json("GET", "/test/platform", {})).body as { byKind: Counts }).byKind;

// The published post, edited then deleted on the platform: one call each.
const beforeChanges = await byKind();
const changed = await Effect.runPromise(
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const { headers, postId, targetId, workspaceId } = answered;
    yield* publishing.EditTarget({ postId, workspaceId, targetId, part: 0, text: "Hello again, edited" }, { headers, consistency: "strong" });
    const targetOf = publishing.Details.get(postId, { headers }).pipe(
      Effect.map((state) => (state?._tag === "Created" ? state.targets[0] : undefined)),
    );
    const edited = yield* waitFor(targetOf, (target) => target?.editedAt !== undefined);
    yield* publishing.UnpublishTarget({ postId, targetId }, { headers, consistency: "strong" });
    const removed = yield* waitFor(targetOf, (target) => target?.removedAt !== undefined);
    return { edited: edited?.editedAt !== undefined, removed: removed?.removedAt !== undefined };
  }).pipe(Effect.provide(clients)),
);
const afterChanges = await byKind();
check("answers: the post is edited on the platform", changed.edited, changed);
check("answers: the post is deleted from the platform", changed.removed, changed);
check(
  "answers: one edit and one deletion reached the platform",
  afterChanges.edit - beforeChanges.edit === 1 && afterChanges.remove - beforeChanges.remove === 1,
  { beforeChanges, afterChanges },
);

// A queue: posts sent to its next free time take one time each, a day apart.
const queued = await Effect.runPromise(
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const { headers, socialAccountId, workspaceId } = answered;
    const queueId = QueueId.make(`queue-${Date.now()}`);
    const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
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
          targets: [{ targetId: PostTargetId.make(`target-queued-${n}-${queueId}`), socialAccountId }],
          when: { _tag: "NextSlot" },
          queueId,
          allowDuplicate: false,
        },
        { headers, consistency: "strong" },
      );
      const state = yield* waitFor(publishing.Details.get(postId, { headers }), (post) => post?._tag === "Created" && post.status._tag === "Scheduled");
      if (state?._tag === "Created" && state.status._tag === "Scheduled") times.push(DateTime.toEpochMillis(state.status.schedule.at));
    }
    return times;
  }).pipe(Effect.provide(clients)),
);
check("queue: two posts take the queue's next two free times, a day apart", queued.length === 2 && queued[1]! - queued[0]! === 86_400_000, queued);

const lost = await flow("loses", { _tag: "lose" });
check("loses: the target ends unconfirmed", resultOf(lost.finished) === "unconfirmed", lost.finished);
check("loses: nothing is sent twice", lost.sent === 1 && lost.calls === 1, lost);

await json("POST", "/test/platform", {}, { _tag: "answer" });

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);

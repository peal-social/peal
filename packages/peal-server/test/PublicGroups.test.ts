import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { apiVersion } from "peal-contract/Version";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// The public API through HTTP alone, over every model in memory: one test
// per group, the answers every request gets, and one flow from a connected
// social account to a post published once. Synthetic ids and text only.

/** A 1×1 PNG. */
const png = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STRIPE_SECRET_KEY: "sk_test_synthetic_public_api",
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
  readonly headers: Readonly<Record<string, string>>;
  readonly body: any;
}

/** Sends a request to the served server and reads its JSON answer, if any. */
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
      headers: response.headers,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

/** Reads until `done` holds, every 50 ms for up to 15 seconds. */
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
  "media:delete",
  "post:read",
  "post:create",
  "post:schedule",
  "post:update",
  "post:delete",
  "post:publish",
  "post:approve",
  "billing:read",
  "audit-logs:read",
  "member:read",
  "organization:update",
];

/** A person's workspace and an API key of theirs, sent as a script sends it: no workspace header. */
const opened = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic workspace", slug: slugOf(`public-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, permissions);

    return { owner, workspaceId, key: { authorization: `Bearer ${key}` } };
  });

/** A social account connected on the fake platform, through the test route, until it is active. */
const connected = (name: string, workspaceId: string, key: Record<string, string>) =>
  Effect.gen(function* () {
    const answer = yield* call(
      "POST",
      "/test/connect",
      { ...key, "peal-workspace": workspaceId, origin },
      {
        workspaceId,
        platform: "mastodon",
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

/** A PNG uploaded through the public API, until it is ready. */
const uploaded = (key: Record<string, string>, idempotencyKey?: string) =>
  Effect.gen(function* () {
    const created = yield* call(
      "POST",
      "/api/v1/media",
      { ...key, ...(idempotencyKey === undefined ? {} : { "idempotency-key": idempotencyKey }) },
      { contentType: "image/png", byteSize: png.byteLength, fileName: "synthetic.png" },
    );
    assert.strictEqual(created.status, 200, JSON.stringify(created.body));
    assert.strictEqual(created.body.media.status, "pending");
    const [request] = created.body.upload.requests;
    assert.isDefined(request);
    // The signed request goes to the local bucket's test route; send it as a browser would.
    const sent = yield* HttpClient.execute(
      HttpClientRequest.put(new URL(request.request.url).pathname).pipe(
        HttpClientRequest.setHeaders(request.request.headers),
        HttpClientRequest.bodyUint8Array(png, "image/png"),
      ),
    ).pipe(Effect.orDie);
    assert.strictEqual(sent.status, 200);
    const id: string = created.body.media.id;
    const completed = yield* call("POST", `/api/v1/media/${id}/complete`, key);
    assert.strictEqual(completed.status, 200, JSON.stringify(completed.body));
    yield* until(call("GET", `/api/v1/media/${id}`, key), (read) => read.body?.status === "ready");

    return id;
  });

const draft = (socialAccountId: string, text = "A synthetic draft") => ({
  content: { parts: [{ text }] },
  targets: [{ socialAccountId }],
});

describe("the public API", () => {
  it.live(
    "answers who is asking and in which workspace, in the error envelope",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, key } = yield* opened("answers");

        const workspace = yield* call("GET", "/api/v1/workspace", key);
        assert.deepInclude(workspace.body, {
          id: workspaceId,
          slug: slugOf(`public-answers`),
          twoStepRequired: false,
        });
        assert.strictEqual(workspace.headers["peal-version"], apiVersion);
        assert.strictEqual(workspace.headers["cache-control"], "private, no-store");
        const openApi = yield* call("GET", "/api/v1/openapi.json", {});
        assert.strictEqual(openApi.status, 200);
        assert.strictEqual(
          openApi.headers["cache-control"],
          "public, max-age=300, stale-while-revalidate=3600",
        );
        const members = yield* call("GET", "/api/v1/members", key);
        assert.deepStrictEqual(members.body.items, [{ userId: owner.userId, role: "owner" }]);

        const anonymous = yield* call("GET", "/api/v1/workspace", {
          "x-request-id": "synthetic-request-1",
        });
        assert.strictEqual(anonymous.status, 401);
        assert.deepStrictEqual(anonymous.body, {
          _tag: "Unauthenticated",
          code: "unauthenticated",
          message:
            "Send an API key as a bearer token, or sign in: the request has no valid credentials.",
          requestId: "synthetic-request-1",
        });
        assert.strictEqual(anonymous.headers["x-request-id"], "synthetic-request-1");

        // An unbound credential (browser session) omitting Peal-Workspace gets 400 with actionable guidance.
        const stranger = yield* signUp("stranger");
        const omittedWorkspace = yield* call("GET", "/api/v1/workspace", browser(stranger));
        assert.strictEqual(omittedWorkspace.status, 400);
        assert.deepInclude(omittedWorkspace.body, {
          _tag: "WorkspaceHeaderRequired",
          code: "workspace_header_required",
        });
        assert.include(String(omittedWorkspace.body.message), "Peal-Workspace");

        const blankWorkspace = yield* call("GET", "/api/v1/workspace", {
          ...browser(stranger),
          "peal-workspace": "   ",
        });
        assert.strictEqual(blankWorkspace.status, 400);
        assert.deepInclude(blankWorkspace.body, {
          _tag: "WorkspaceHeaderRequired",
          code: "workspace_header_required",
        });

        // A workspace the caller is not in is not found, whether it exists or not.
        const elsewhere = yield* call("GET", "/api/v1/workspace", browser(stranger, workspaceId));
        assert.strictEqual(elsewhere.status, 404);
        assert.deepInclude(elsewhere.body, {
          _tag: "WorkspaceNotFound",
          code: "workspace_not_found",
        });

        const missing = yield* call("GET", "/api/v1/nothing-here", key);
        assert.strictEqual(missing.status, 404);
        assert.deepInclude(missing.body, { code: "not_found" });
        const spelled = yield* call("GET", "/api/v1/posts/..%2Fworkspace", key);
        assert.strictEqual(spelled.status, 400);
        assert.deepInclude(spelled.body, { code: "bad_request" });

        const invalid = yield* call("POST", "/api/v1/posts", key, {
          content: { parts: [] },
          targets: [],
        });
        assert.strictEqual(invalid.status, 400);
        assert.deepInclude(invalid.body, { _tag: "InvalidRequest", code: "invalid_request" });
        assert.isAbove(invalid.body.issues.length, 0);
        assert.strictEqual(invalid.body.issues[0].path[0], "body");

        // 2 MiB, past the 1 MiB a tag's endpoint reads: refused before any route.
        const tooLarge = yield* call("POST", "/api/v1/tags", key, {
          name: "x".repeat(2 * 1024 * 1024),
          colour: "red",
        });
        assert.strictEqual(tooLarge.status, 413);
        assert.deepInclude(tooLarge.body, { code: "payload_too_large" });
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "reads and changes the social accounts, and makes connect links",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("accounts");
        const id = yield* connected("accounts", workspaceId, key);

        const listed = yield* call("GET", "/api/v1/social-accounts", key);
        assert.deepStrictEqual(
          listed.body.items.map((item: { id: string; platform: string }) => [
            item.id,
            item.platform,
          ]),
          [[id, "mastodon"]],
        );
        assert.isNull(listed.body.nextCursor);

        const renamed = yield* call("PATCH", `/api/v1/social-accounts/${id}`, key, {
          label: "Synthetic label",
        });
        assert.deepInclude(renamed.body, { label: "Synthetic label" });
        const off = yield* call("POST", `/api/v1/social-accounts/${id}/disable`, key);
        assert.deepInclude(off.body, { status: "disabled" });
        const on = yield* call("POST", `/api/v1/social-accounts/${id}/enable`, key);
        assert.deepInclude(on.body, { status: "active" });

        const link = yield* call("POST", "/api/v1/connect-links", key, {
          platforms: ["bluesky"],
          hours: 2,
        });
        assert.strictEqual(link.status, 200, JSON.stringify(link.body));
        assert.match(link.body.url, /\/connect\/link#[\w-]+$/u);
        // A workspace with no partner sends no one back: neither to a script nor to another site.
        for (const returnUrl of ["javascript:alert(1)", "https://elsewhere.example/done"]) {
          const refused = yield* call("POST", "/api/v1/connect-links", key, {
            platforms: ["bluesky"],
            hours: 2,
            returnUrl,
          });
          assert.strictEqual(refused.status, 400, JSON.stringify(refused.body));
          assert.deepInclude(refused.body, { code: "invalid_request", field: "body.returnUrl" });
        }
        const status = yield* call("GET", `/api/v1/connect-links/${link.body.id}`, key);
        assert.deepInclude(status.body, { status: "pending", platforms: ["bluesky"] });
        const revoked = yield* call("DELETE", `/api/v1/connect-links/${link.body.id}`, key);
        assert.strictEqual(revoked.status, 204);
        const after = yield* call("GET", `/api/v1/connect-links/${link.body.id}`, key);
        assert.deepInclude(after.body, { status: "revoked" });

        const gone = yield* call("DELETE", `/api/v1/social-accounts/${id}`, key);
        assert.strictEqual(gone.status, 204);
        const read = yield* call("GET", `/api/v1/social-accounts/${id}`, key);
        assert.strictEqual(read.status, 404);
        assert.deepInclude(read.body, { code: "social_account_not_found" });
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "uploads, describes, lists and deletes a file, and a retry under one key makes one file",
    () =>
      Effect.gen(function* () {
        const { key } = yield* opened("media");
        const id = yield* uploaded(key, "synthetic-upload-key");
        const again = yield* call(
          "POST",
          "/api/v1/media",
          { ...key, "idempotency-key": "synthetic-upload-key" },
          {
            contentType: "image/png",
            byteSize: png.byteLength,
            fileName: "synthetic.png",
          },
        );
        assert.strictEqual(again.body.media.id, id);
        const otherBody = yield* call(
          "POST",
          "/api/v1/media",
          { ...key, "idempotency-key": "synthetic-upload-key" },
          {
            contentType: "image/png",
            byteSize: png.byteLength + 1,
          },
        );
        assert.strictEqual(otherBody.status, 409);
        assert.deepInclude(otherBody.body, { code: "idempotency_key_reused" });

        const read = yield* call("GET", `/api/v1/media/${id}`, key);
        assert.deepInclude(read.body, {
          kind: "image",
          contentType: "image/png",
          byteSize: png.byteLength,
        });
        assert.deepInclude(read.body.metadata, { width: 1, height: 1 });
        const described = yield* call("PATCH", `/api/v1/media/${id}`, key, {
          altText: "A synthetic dot",
        });
        assert.deepInclude(described.body, { altText: "A synthetic dot" });
        const listed = yield* until(
          call("GET", "/api/v1/media?status=ready", key),
          (page) => page.body?.items?.length === 1,
        );
        assert.strictEqual(listed.body.items[0].id, id);
        const unsupported = yield* call("POST", "/api/v1/media", key, {
          contentType: "text/x-synthetic",
          byteSize: 10,
        });
        assert.strictEqual(unsupported.status, 415);

        const deleted = yield* call("DELETE", `/api/v1/media/${id}`, key);
        assert.strictEqual(deleted.status, 204);
        const missing = yield* call("GET", `/api/v1/media/${id}`, key);
        assert.strictEqual(missing.status, 404);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "one idempotency key on edits of two posts gives each post targets of its own, and both go out",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("edits");
        const account = yield* connected("edits", workspaceId, key);
        const first = yield* call(
          "POST",
          "/api/v1/posts",
          key,
          draft(account, "A synthetic draft"),
        );
        const second = yield* call(
          "POST",
          "/api/v1/posts",
          key,
          draft(account, "Another synthetic draft"),
        );
        const ids: ReadonlyArray<string> = [first.body.id, second.body.id];
        const edit = (postId: string, text: string) =>
          call(
            "PUT",
            `/api/v1/posts/${postId}`,
            { ...key, "idempotency-key": "synthetic-edit-key" },
            draft(account, text),
          );

        const firstEdit = yield* edit(first.body.id, "First synthetic edit");
        const secondEdit = yield* edit(second.body.id, "Second synthetic edit");
        assert.strictEqual(secondEdit.status, 200, JSON.stringify(secondEdit.body));
        assert.notStrictEqual(secondEdit.body.targets[0].id, firstEdit.body.targets[0].id);
        // The same request again is the same edit: the same targets.
        const retried = yield* edit(second.body.id, "Second synthetic edit");
        assert.strictEqual(retried.body.targets[0].id, secondEdit.body.targets[0].id);

        for (const postId of ids) {
          const sent = yield* call("POST", `/api/v1/posts/${postId}/send`, key);
          assert.strictEqual(sent.status, 200, JSON.stringify(sent.body));
        }
        for (const postId of ids) {
          const finished = yield* until(
            call("GET", `/api/v1/posts/${postId}`, key),
            (read) => read.body?.status === "finished",
          );
          assert.strictEqual(finished.body.result, "published");
        }
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "writes, tags, schedules, takes back, cancels and deletes posts",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("posts");
        const account = yield* connected("posts", workspaceId, key);

        const created = yield* call(
          "POST",
          "/api/v1/posts",
          { ...key, "idempotency-key": "synthetic-post-key" },
          draft(account),
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        assert.deepInclude(created.body, { status: "draft", scheduledAt: null });
        const postId: string = created.body.id;
        const retried = yield* call(
          "POST",
          "/api/v1/posts",
          { ...key, "idempotency-key": "synthetic-post-key" },
          draft(account),
        );
        assert.strictEqual(retried.body.id, postId);
        const reused = yield* call(
          "POST",
          "/api/v1/posts",
          { ...key, "idempotency-key": "synthetic-post-key" },
          draft(account, "Another text"),
        );
        assert.strictEqual(reused.status, 409);
        assert.deepInclude(reused.body, { code: "idempotency_key_reused" });

        const edited = yield* call(
          "PUT",
          `/api/v1/posts/${postId}`,
          key,
          draft(account, "An edited synthetic draft"),
        );
        assert.strictEqual(edited.body.content.parts[0].text, "An edited synthetic draft");

        const tag = yield* call("POST", "/api/v1/tags", key, { name: "Synthetic", colour: "teal" });
        assert.deepInclude(tag.body, { name: "Synthetic", colour: "teal" });
        const tagged = yield* call("PUT", `/api/v1/posts/${postId}/tags`, key, {
          tagIds: [tag.body.id],
        });
        assert.deepStrictEqual(tagged.body, { tagIds: [tag.body.id] });

        const now = yield* DateTime.now;
        const at = DateTime.formatIso(DateTime.add(now, { hours: 2 }));
        const scheduled = yield* call("POST", `/api/v1/posts/${postId}/schedule`, key, {
          schedule: { type: "at", at, timeZone: "Europe/Paris" },
        });
        assert.strictEqual(scheduled.status, 200, JSON.stringify(scheduled.body));
        assert.deepInclude(scheduled.body, { status: "scheduled", timeZone: "Europe/Paris" });
        // Five minutes ago: past the minute's grace. Forty days ago, in an earlier month, whose posts billing
        // counts no more: refused as past too, before any month is claimed.
        for (const ago of [{ minutes: 5 }, { days: 40 }]) {
          const pastNow = yield* DateTime.now;
          const past = yield* call("POST", `/api/v1/posts/${postId}/schedule`, key, {
            schedule: {
              type: "at",
              at: DateTime.formatIso(DateTime.subtract(pastNow, ago)),
            },
          });
          assert.strictEqual(past.status, 422, JSON.stringify(past.body));
          assert.deepInclude(past.body, { code: "schedule_in_past" });
        }
        const badZone = yield* call("POST", `/api/v1/posts/${postId}/schedule`, key, {
          schedule: { type: "at", at, timeZone: "Not/AZone" },
        });
        assert.strictEqual(badZone.status, 400);
        assert.deepInclude(badZone.body, { code: "invalid_request" });

        const back = yield* call("POST", `/api/v1/posts/${postId}/unschedule`, key);
        assert.deepInclude(back.body, { status: "draft" });
        const cancelled = yield* call("POST", `/api/v1/posts/${postId}/cancel`, key);
        assert.deepInclude(cancelled.body, { status: "cancelled" });
        const conflict = yield* call("PUT", `/api/v1/posts/${postId}`, key, draft(account));
        assert.strictEqual(conflict.status, 409);
        assert.deepInclude(conflict.body, { code: "invalid_transition" });

        const listed = yield* until(
          call("GET", "/api/v1/posts?status=cancelled", key),
          (page) => page.body?.items?.length === 1,
        );
        assert.strictEqual(listed.body.items[0].id, postId);

        const deleted = yield* call("DELETE", `/api/v1/posts/${postId}`, key);
        assert.strictEqual(deleted.status, 204);
        const missing = yield* call("GET", `/api/v1/posts/${postId}`, key);
        assert.strictEqual(missing.status, 404);
        assert.deepInclude(missing.body, { code: "post_not_found" });

        const approvals = yield* call("PUT", "/api/v1/approval-settings", key, {
          approvals: "always",
        });
        assert.deepStrictEqual(approvals.body, { approvals: "always" });
        const read = yield* call("GET", "/api/v1/approval-settings", key);
        assert.deepStrictEqual(read.body, { approvals: "always" });
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "keeps queues, signatures and social account sets",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("library");
        const account = yield* connected("library", workspaceId, key);

        const queue = yield* call("POST", "/api/v1/queues", key, {
          name: "Mornings",
          week: [{ day: "monday", time: "09:30" }],
          timeZone: "Europe/Paris",
          socialAccountIds: [account],
        });
        assert.strictEqual(queue.status, 200, JSON.stringify(queue.body));
        assert.deepInclude(queue.body, {
          name: "Mornings",
          week: [{ day: "monday", time: "09:30" }],
        });
        const twin = yield* call("POST", "/api/v1/queues", key, {
          name: "mornings",
          week: [],
          timeZone: "UTC",
          socialAccountIds: [],
        });
        assert.strictEqual(twin.status, 409);
        assert.deepInclude(twin.body, { code: "name_in_use" });
        const replaced = yield* call("PUT", `/api/v1/queues/${queue.body.id}`, key, {
          name: "Evenings",
          week: [{ day: "friday", time: "18:00" }],
          timeZone: "Europe/Paris",
          socialAccountIds: [account],
        });
        assert.deepInclude(replaced.body, { name: "Evenings" });

        const signature = yield* call("POST", "/api/v1/signatures", key, {
          name: "Sign-off",
          text: "Sent with care",
          scope: { type: "platform", platform: "mastodon" },
        });
        assert.strictEqual(signature.status, 200, JSON.stringify(signature.body));
        assert.deepInclude(signature.body, { scope: { type: "platform", platform: "mastodon" } });

        const set = yield* call("POST", "/api/v1/social-account-sets", key, {
          name: "Everyone",
          socialAccountIds: [account],
        });
        assert.strictEqual(set.status, 200, JSON.stringify(set.body));
        assert.deepInclude(set.body, { socialAccountIds: [account], options: [] });

        for (const path of [
          `/api/v1/queues/${queue.body.id}`,
          `/api/v1/signatures/${signature.body.id}`,
          `/api/v1/social-account-sets/${set.body.id}`,
        ]) {
          assert.strictEqual((yield* call("DELETE", path, key)).status, 204, path);
          assert.strictEqual((yield* call("GET", path, key)).status, 404, path);
        }
      }).pipe(Effect.provide(served())),
    60_000,
  );

  // The release's changelog posts went out under a key holding `post:create`
  // and `post:schedule`, as the contract asks, and the API answered 403 for
  // `post:read` after making them (production, 2026-12-01): a command's
  // answer is what the caller just changed, and needs no other permission.
  it.live(
    "answers a command to a key that holds only what the contract says the command needs",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, key } = yield* opened("narrow");
        const account = yield* connected("narrow", workspaceId, key);
        const narrow = (permissions: ReadonlyArray<string>) =>
          secretOf(owner, workspaceId, permissions).pipe(
            Effect.map((secret) => ({ authorization: `Bearer ${secret}` })),
          );
        const writer = yield* narrow(["post:create", "post:schedule"]);

        const now = yield* DateTime.now;
        const at = DateTime.formatIso(DateTime.add(now, { hours: 2 }));
        const scheduled = yield* call(
          "POST",
          "/api/v1/posts",
          { ...writer, "idempotency-key": "synthetic-narrow-post" },
          {
            ...draft(account, "A synthetic post from a narrow key"),
            schedule: { type: "at", at, timeZone: "Europe/Paris" },
          },
        );
        assert.strictEqual(scheduled.status, 200, JSON.stringify(scheduled.body));
        assert.deepInclude(scheduled.body, { status: "scheduled" });
        const again = yield* call(
          "POST",
          "/api/v1/posts",
          { ...writer, "idempotency-key": "synthetic-narrow-post" },
          {
            ...draft(account, "A synthetic post from a narrow key"),
            schedule: { type: "at", at, timeZone: "Europe/Paris" },
          },
        );
        assert.strictEqual(again.status, 200, JSON.stringify(again.body));
        assert.strictEqual(again.body.id, scheduled.body.id);
        const back = yield* call("POST", `/api/v1/posts/${scheduled.body.id}/unschedule`, writer);
        assert.strictEqual(back.status, 200, JSON.stringify(back.body));
        assert.deepInclude(back.body, { status: "draft" });

        // It still reads nothing it did not just change.
        const read = yield* call("GET", `/api/v1/posts/${scheduled.body.id}`, writer);
        assert.strictEqual(read.status, 403);
        assert.deepInclude(read.body, { code: "forbidden", permission: "post:read" });
        const listed = yield* call("GET", "/api/v1/posts", writer);
        assert.strictEqual(listed.status, 403);

        const librarian = yield* narrow(["post:update"]);
        const tag = yield* call("POST", "/api/v1/tags", librarian, {
          name: "Synthetic narrow",
          colour: "teal",
        });
        assert.strictEqual(tag.status, 200, JSON.stringify(tag.body));
        assert.deepInclude(tag.body, { name: "Synthetic narrow" });

        const connector = yield* narrow(["social-accounts:connect"]);
        const renamed = yield* call("PATCH", `/api/v1/social-accounts/${account}`, connector, {
          label: "Synthetic narrow label",
        });
        assert.strictEqual(renamed.status, 200, JSON.stringify(renamed.body));
        assert.deepInclude(renamed.body, { label: "Synthetic narrow label" });

        const uploader = yield* narrow(["media:upload"]);
        const created = yield* call("POST", "/api/v1/media", uploader, {
          contentType: "image/png",
          byteSize: png.byteLength,
          fileName: "synthetic.png",
        });
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        assert.deepInclude(created.body.media, { status: "pending" });

        // A key with none of a group's command permissions reads nothing through an answer.
        const reader = yield* narrow(["billing:read"]);
        const refused = yield* call("POST", "/api/v1/posts", reader, draft(account));
        assert.strictEqual(refused.status, 403);
        assert.deepInclude(refused.body, { permission: "post:create" });
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "connects, uploads, schedules and publishes once, through the public API alone",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("flow");
        const account = yield* connected("flow", workspaceId, key);
        const mediaId = yield* uploaded(key);

        const now = yield* DateTime.now;
        const at = DateTime.formatIso(DateTime.add(now, { seconds: 2 }));
        const created = yield* call(
          "POST",
          "/api/v1/posts",
          { ...key, "idempotency-key": "synthetic-flow" },
          {
            content: { parts: [{ text: "Hello from a synthetic public flow", media: [mediaId] }] },
            targets: [{ socialAccountId: account }],
            schedule: { type: "at", at, timeZone: "Europe/Paris" },
          },
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        assert.strictEqual(created.body.status, "scheduled");

        const finished = yield* until(
          call("GET", `/api/v1/posts/${created.body.id}`, key),
          (read) => read.body?.status === "finished",
        );
        assert.strictEqual(finished.body.result, "published");
        assert.deepInclude(finished.body.targets[0], {
          socialAccountId: account,
          status: "published",
          retryable: false,
        });
        assert.isNotNull(finished.body.targets[0].platformPostId);

        // The platform took it once.
        const platform = yield* call("GET", "/test/platform", {});
        assert.strictEqual(platform.body.calls, 1);
        assert.strictEqual(platform.body.posts.length, 1);

        const usage = yield* until(
          call("GET", "/api/v1/usage", key),
          (read) => read.body?.meters?.posts?.used === 1,
        );
        assert.deepInclude(usage.body, { billing: true });

        const log = yield* until(call("GET", "/api/v1/audit-logs", key), (page) =>
          (page.body?.items ?? []).some(
            (entry: { action: string }) => entry.action === "publishing.sendPost",
          ),
        );
        const sent = log.body.items.find(
          (entry: { action: string }) => entry.action === "publishing.sendPost",
        );
        assert.deepInclude(sent, { surface: "api", result: "success" });
      }).pipe(Effect.provide(served())),
    60_000,
  );
});

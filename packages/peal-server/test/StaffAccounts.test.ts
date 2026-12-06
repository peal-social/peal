import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceName } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { refusalOf } from "../src/Auth/StaffAccountRules.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, openWorkspace, origin, signUp, type Person } from "./accounts.ts";
import { code1 } from "./fixtures.ts";
import { unique } from "./stores/support.ts";
import { ports } from "./support.ts";

// Staff's actions on accounts on a real HTTP server: a ban and its lifting,
// acting as someone and stopping, each with a reason (but the stop) and
// each kept in the staff's audit log. Synthetic accounts only.

const options = { secret: inMemorySecret, requireEmailVerification: false, rateLimit: false };

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, options),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([code1]))),
  );
};

interface Answer {
  readonly status: number;
  readonly body: any;
  readonly setCookies: ReadonlyArray<string>;
}

const post = (path: string, body: unknown, headers: Record<string, string>) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(
    Effect.flatMap((response) =>
      Effect.map(
        Effect.orElseSucceed(response.json, () => null),
        (json): Answer => ({
          status: response.status,
          body: json,
          setCookies:
            response.headers["set-cookie"] === undefined
              ? []
              : [response.headers["set-cookie"]].flat(),
        }),
      ),
    ),
  );

const get = (path: string, headers: Record<string, string>) =>
  HttpClient.execute(HttpClientRequest.get(path).pipe(HttpClientRequest.setHeaders(headers))).pipe(
    Effect.flatMap((response) =>
      Effect.map(
        Effect.orElseSucceed(response.json, () => null),
        (json) => ({ status: response.status, body: json as any }),
      ),
    ),
  );

/** A browser's cookie header once it applied `setCookies`: an emptied or expired cookie goes. */
const jar = (cookie: string, setCookies: ReadonlyArray<string>) => {
  const cookies = new Map(
    cookie
      .split(/;\s*/u)
      .filter((pair) => pair.includes("="))
      .map(
        (pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)] as const,
      ),
  );
  for (const line of setCookies.flatMap((header) => header.split(/,(?=\s*[\w.-]+=)/u))) {
    const [pair = "", ...attributes] = line.trim().split(/;\s*/u);
    const name = pair.slice(0, pair.indexOf("="));
    const value = pair.slice(pair.indexOf("=") + 1);
    if (value === "" || attributes.some((a) => /^max-age=0$/iu.test(a))) cookies.delete(name);
    else cookies.set(name, value);
  }
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
};

const staffMember = Effect.gen(function* () {
  const desk = yield* signUp(`staff-${unique()}`);
  const auth = yield* Auth;
  const instance = yield* auth.auth;
  const context = yield* Effect.promise(() => instance.$context);
  yield* Effect.promise(() => context.internalAdapter.updateUser(desk.userId, { role: "admin" }));
  return desk;
}).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

const readingAs = (desk: Person) => {
  const { origin: _, ...headers } = browser(desk);
  return headers;
};

const logOf = (desk: Person, targetId: string, count: number) =>
  HttpClient.execute(
    HttpClientRequest.query("/staff/audit-logs/StaffEntries").pipe(
      HttpClientRequest.setHeaders(readingAs(desk)),
      HttpClientRequest.bodyJsonUnsafe({ input: { targetId } }),
    ),
  ).pipe(
    Effect.flatMap((response) => response.json),
    Effect.map((body: any) => body.entries as ReadonlyArray<any>),
    Effect.repeat({
      schedule: Schedule.spaced("20 millis"),
      until: (entries) => entries.length >= count,
      times: 100,
    }),
  );

describe("staff's rules on accounts", () => {
  const now = DateTime.makeUnsafe("2026-12-01T10:00:00Z");
  const person = { userId: "user-1", banned: false, staff: false, confirmed: true, twoStep: false };

  it("staff never ban or act as themselves, never act as other staff or a banned account, and lift only a ban that holds", () => {
    assert.deepStrictEqual(
      refusalOf("user-1", person, { action: "ban", expiresAt: Option.none() }, now),
      Option.some("self"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", person, { action: "ban", expiresAt: Option.none() }, now),
      Option.none(),
    );
    assert.deepStrictEqual(
      refusalOf(
        "staff-1",
        person,
        { action: "ban", expiresAt: Option.some(DateTime.makeUnsafe("2026-12-01T09:00:00Z")) },
        now,
      ),
      Option.some("expired"),
    );
    assert.deepStrictEqual(
      refusalOf(
        "staff-1",
        { ...person, banned: true },
        { action: "ban", expiresAt: Option.none() },
        now,
      ),
      Option.some("banned"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", person, { action: "unban" }, now),
      Option.some("notBanned"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", { ...person, banned: true }, { action: "unban" }, now),
      Option.none(),
    );
    assert.deepStrictEqual(
      refusalOf("user-1", person, { action: "impersonate" }, now),
      Option.some("self"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", { ...person, staff: true }, { action: "impersonate" }, now),
      Option.some("staff"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", { ...person, banned: true }, { action: "impersonate" }, now),
      Option.some("banned"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", person, { action: "impersonate" }, now),
      Option.none(),
    );
  });

  it("staff sign out anyone but themselves, confirm only an address not confirmed, and reset no staff's second step nor one that is not there", () => {
    assert.deepStrictEqual(
      refusalOf("user-1", person, { action: "signOut" }, now),
      Option.some("self"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", { ...person, staff: true }, { action: "signOut" }, now),
      Option.none(),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", person, { action: "resendConfirmation" }, now),
      Option.some("confirmed"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", { ...person, confirmed: false }, { action: "resendConfirmation" }, now),
      Option.none(),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", person, { action: "resetTwoStep" }, now),
      Option.some("noTwoStep"),
    );
    assert.deepStrictEqual(
      refusalOf(
        "staff-1",
        { ...person, twoStep: true, staff: true },
        { action: "resetTwoStep" },
        now,
      ),
      Option.some("staff"),
    );
    assert.deepStrictEqual(
      refusalOf("user-1", { ...person, twoStep: true }, { action: "resetTwoStep" }, now),
      Option.some("self"),
    );
    assert.deepStrictEqual(
      refusalOf("staff-1", { ...person, twoStep: true }, { action: "resetTwoStep" }, now),
      Option.none(),
    );
  });
});

describe("staff's actions on accounts", () => {
  it.live(
    "staff ban an account with a reason, which ends its sessions; lift it; and both are kept in the staff's audit log",
    () =>
      Effect.gen(function* () {
        const desk = yield* staffMember;
        const someone = yield* signUp(`someone-${unique()}`);

        const noReason = yield* post(
          `/staff/users/${someone.userId}/ban`,
          { expiresAt: null },
          browser(desk),
        );
        assert.strictEqual(noReason.status, 400);
        const byThem = yield* post(
          `/staff/users/${desk.userId}/ban`,
          { reason: "Spam", expiresAt: null },
          browser(someone),
        );
        assert.strictEqual(byThem.status, 403);
        const self = yield* post(
          `/staff/users/${desk.userId}/ban`,
          { reason: "Testing", expiresAt: null },
          browser(desk),
        );
        assert.strictEqual(self.status, 409);
        assert.strictEqual(self.body.reason, "self");

        const banned = yield* post(
          `/staff/users/${someone.userId}/ban`,
          { reason: "Sent spam to many accounts", expiresAt: null },
          browser(desk),
        );
        assert.strictEqual(banned.status, 200);
        const read = yield* get(`/staff/users/${someone.userId}`, readingAs(desk));
        assert.strictEqual(read.body.banned, true);
        assert.strictEqual(read.body.banReason, "Sent spam to many accounts");
        assert.strictEqual(read.body.openSessions, 0);
        // Their session ended with the ban.
        assert.strictEqual(
          (yield* get("/api/auth/get-session?disableCookieCache=true", { cookie: someone.cookie }))
            .body,
          null,
        );

        const lifted = yield* post(
          `/staff/users/${someone.userId}/unban`,
          { reason: "Appeal accepted" },
          browser(desk),
        );
        assert.strictEqual(lifted.status, 200);
        const again = yield* post(
          `/staff/users/${someone.userId}/unban`,
          { reason: "Twice" },
          browser(desk),
        );
        assert.strictEqual(again.status, 409);
        assert.strictEqual(again.body.reason, "notBanned");

        const entries = yield* logOf(desk, someone.userId, 3);
        assert.deepStrictEqual(
          entries.map(({ action, reason, result }) => ({ action, reason, result })),
          [
            { action: "accountsStaff.unban", reason: "Twice", result: "failure" },
            { action: "accountsStaff.unban", reason: "Appeal accepted", result: "success" },
            {
              action: "accountsStaff.ban",
              reason: "Sent spam to many accounts",
              result: "success",
            },
          ],
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "staff sign an account out everywhere, and refuse what it does not need, each kept with its reason",
    () =>
      Effect.gen(function* () {
        const desk = yield* staffMember;
        const someone = yield* signUp(`someone-${unique()}`);
        const out = yield* post(
          `/staff/users/${someone.userId}/sign-out`,
          { reason: "Reported a stolen laptop" },
          browser(desk),
        );
        assert.strictEqual(out.status, 200);
        assert.strictEqual(
          (yield* get("/api/auth/get-session?disableCookieCache=true", { cookie: someone.cookie }))
            .body,
          null,
        );
        // Its address is not confirmed yet: its link goes again. It has no second step to reset.
        const confirm = yield* post(
          `/staff/users/${someone.userId}/resend-confirmation`,
          { reason: "Lost the email" },
          browser(desk),
        );
        assert.deepStrictEqual([confirm.status, confirm.body], [200, { sent: true }]);
        const reset = yield* post(
          `/staff/users/${someone.userId}/reset-two-step`,
          { reason: "Lost their phone" },
          browser(desk),
        );
        assert.deepStrictEqual([reset.status, reset.body.reason], [409, "noTwoStep"]);
        const entries = yield* logOf(desk, someone.userId, 3);
        assert.deepStrictEqual(
          entries.map(({ action, result }) => ({ action, result })),
          [
            { action: "accountsStaff.resetTwoStep", result: "failure" },
            { action: "accountsStaff.resendConfirmation", result: "success" },
            { action: "accountsStaff.signOutEverywhere", result: "success" },
          ],
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "staff act as an account with a reason, see its session as theirs, and stop, which signs them back in; both are kept",
    () =>
      Effect.gen(function* () {
        const desk = yield* staffMember;
        const workspace = `ws-${unique()}`;
        const someone = yield* openWorkspace(workspace);
        const other = yield* staffMember;

        const onStaff = yield* post(
          `/staff/users/${other.userId}/impersonate`,
          { reason: "Help" },
          browser(desk),
        );
        assert.strictEqual(onStaff.status, 409);
        assert.strictEqual(onStaff.body.reason, "staff");

        const started = yield* post(
          `/staff/users/${someone.userId}/impersonate`,
          { reason: "They asked for help with a post" },
          browser(desk),
        );
        assert.strictEqual(started.status, 200);
        const acting = jar(desk.cookie, started.setCookies);
        const session = yield* get("/api/auth/get-session", { cookie: acting });
        assert.strictEqual(session.body.user.id, someone.userId);
        assert.strictEqual(session.body.session.impersonatedBy, desk.userId);

        // organization:update is withheld while acting as someone; allowed draft work is kept in the staff's log too.
        const access = yield* AccessApi.Client;
        const renameRefused = yield* access
          .RenameWorkspace(
            {
              workspaceId: WorkspaceId.make(workspace),
              name: WorkspaceName.make("Renamed for them"),
            },
            {
              headers: { cookie: acting, origin, [workspaceHeader]: workspace },
              consistency: "strong",
            },
          )
          .pipe(Effect.flip);
        assert.strictEqual(renameRefused._tag, "MissingPermission");
        const publishing = yield* PublishingApi.Client;
        yield* publishing.CreatePost(
          {
            postId: PostId.make(`post-${unique()}`),
            workspaceId: WorkspaceId.make(workspace),
            content: { parts: [{ text: "Drafted for them", media: [], delaySeconds: 0 }] },
            targets: [],
          },
          {
            headers: { cookie: acting, origin, [workspaceHeader]: workspace },
            consistency: "strong",
          },
        );

        // Better Auth's own route is closed: the end goes through Peal's.
        assert.strictEqual(
          (yield* post("/api/auth/admin/stop-impersonating", {}, { cookie: acting, origin }))
            .status,
          404,
        );
        assert.strictEqual(
          (yield* post("/staff/impersonation/stop", {}, { cookie: desk.cookie, origin })).status,
          401,
        );
        const stopped = yield* post("/staff/impersonation/stop", {}, { cookie: acting, origin });
        assert.strictEqual(stopped.status, 200);
        const back = yield* get("/api/auth/get-session", {
          cookie: jar(acting, stopped.setCookies),
        });
        assert.strictEqual(back.body.user.id, desk.userId);

        const entries = yield* logOf(desk, someone.userId, 4);
        assert.deepStrictEqual(
          entries.map(({ action, reason, staffId }) => ({ action, reason, staffId })),
          [
            { action: "accountsStaff.stopImpersonating", reason: null, staffId: desk.userId },
            { action: "publishing.createPost", reason: null, staffId: desk.userId },
            { action: "access.renameWorkspace", reason: null, staffId: desk.userId },
            {
              action: "accountsStaff.impersonate",
              reason: "They asked for help with a post",
              staffId: desk.userId,
            },
          ],
        );
      }).pipe(Effect.provide(served())),
  );
});

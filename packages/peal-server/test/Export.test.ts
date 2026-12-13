import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { type AuthMessage, MemoryAuthMail, Outbox } from "../src/Auth/AuthMail.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, join, openWorkspace, origin, secretOf, type Person } from "./accounts.ts";
import { unique } from "./stores/support.ts";
import { ports } from "./support.ts";

// A person's copy of their data (the right of access), on a real HTTP
// server: what each model keeps of them, the whole of a workspace they
// alone belong to, only what they made in one they share, and an email at
// each copy. Synthetic accounts and content only.

const served = () => {
  const mail = MemoryAuthMail;
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, {
      secret: inMemorySecret,
      mail,
      requireEmailVerification: false,
      rateLimit: false,
    }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]), mail)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ PEAL_TEST_ROUTES: "on" }))),
  );
};

const Connected = Schema.Struct({ socialAccountId: SocialAccountId });

/** A fake Mastodon account connected in `workspaceId` by `owner`, through the test route. */
const connect = (owner: Person, workspaceId: string) =>
  Effect.gen(function* () {
    const key = yield* secretOf(owner, workspaceId, [
      "social-accounts:read",
      "social-accounts:connect",
    ]);
    const tag = unique();
    const response = yield* HttpClient.execute(
      HttpClientRequest.post("/test/connect").pipe(
        HttpClientRequest.setHeaders({
          authorization: `Bearer ${key}`,
          "peal-workspace": workspaceId,
          origin,
        }),
        HttpClientRequest.bodyJsonUnsafe({
          workspaceId,
          platform: "mastodon",
          platformAccountId: `copy-${tag}`,
          handle: `@copy-${tag}@fake.invalid`,
        }),
      ),
    );

    const body = yield* response.json;
    const connected = yield* Schema.decodeUnknownEffect(Connected)(body);

    return connected.socialAccountId;
  }).pipe(Effect.orDie);

/** A draft by `author` in `workspaceId`, on `socialAccountId`. */
const draft = (
  author: Person,
  workspaceId: string,
  socialAccountId: SocialAccountId,
  text: string,
) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const postId = PostId.make(`post-${unique()}`);
    yield* publishing.CreatePost(
      {
        postId,
        workspaceId: WorkspaceId.make(workspaceId),
        content: { parts: [{ text, media: [], delaySeconds: 0 }] },
        targets: [{ targetId: PostTargetId.make(`target-${unique()}`), socialAccountId }],
      },
      { headers: browser(author, workspaceId), consistency: "strong" },
    );

    return postId;
  }).pipe(Effect.orDie);

const exported = (person: Person) => {
  const { origin: _, ...headers } = browser(person);
  return HttpClient.execute(
    HttpClientRequest.get("/api/me/export").pipe(HttpClientRequest.setHeaders(headers)),
  ).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
    Effect.orDie,
  );
};

/** Until `done` holds: the indexes catch up just after a command. */
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 100 }));

/** Copies taken until one holds the person's posts and audit logs, with how many were taken. */
const settledCopy = (person: Person) =>
  Effect.gen(function* () {
    const taken = yield* Ref.make(0);
    const copy = yield* until(
      Ref.update(taken, (n) => n + 1).pipe(Effect.andThen(exported(person))),
      (r) =>
        r.status !== 200 ||
        (r.body.auditLogs.entries.length > 0 && r.body.publishing.posts.length > 0),
    );

    return { ...copy, copies: yield* Ref.get(taken) };
  });

const mailsTo = (email: string) =>
  Effect.flatMap(Outbox, (outbox) => outbox.messages).pipe(
    Effect.map((all) =>
      all.filter(
        (m): m is Extract<AuthMessage, { _tag: "DataExported" }> =>
          m._tag === "DataExported" && m.to === email,
      ),
    ),
  );

const textsOf = (body: any): ReadonlyArray<string> =>
  body.publishing.posts.map((copy: any) => copy.post.content.parts[0].text);

describe("a person's copy of their data", () => {
  it.live(
    "a workspace they alone belong to comes whole; of one they share, only what they wrote; each copy is emailed",
    () =>
      Effect.gen(function* () {
        // A workspace that is the owner's alone, with an account and a post.
        const own = `ws-${unique()}`;
        const owner = yield* openWorkspace(own);
        const ownAccount = yield* connect(owner, own);
        yield* draft(owner, own, ownAccount, "Synthetic post of a workspace of one");

        // A workspace shared with an editor: each writes a post.
        const shared = `ws-${unique()}`;
        const lead = yield* openWorkspace(shared);
        const sharedAccount = yield* connect(lead, shared);
        const editorName = `editor-${unique()}`;
        const editor = yield* join(shared, "editor", editorName);
        yield* draft(editor, shared, sharedAccount, "Synthetic post the editor wrote");
        yield* draft(lead, shared, sharedAccount, "Synthetic post the lead wrote");

        const mine = yield* settledCopy(owner);
        assert.strictEqual(mine.status, 200);
        assert.deepStrictEqual(textsOf(mine.body), ["Synthetic post of a workspace of one"]);
        assert.deepStrictEqual(
          mine.body.socialAccounts.accounts.map((a: any) => [a.workspaceId, a.socialAccountId]),
          [[own, ownAccount]],
        );
        assert.deepStrictEqual(mine.body.webhooks.workspaces, [
          { workspaceId: own, endpoints: [] },
        ]);
        assert.isArray(mine.body.media.files);
        assert.isArray(mine.body.notifications.notices);
        assert.isBoolean(mine.body.notifications.preferences.everyPost);
        assert.isTrue(mine.body.auditLogs.entries.every((e: any) => e.workspaceId === own));
        // The inbox's conversations, the ads, the assistant's counts of the workspace of one; the agent's skills; the hold.
        assert.deepStrictEqual(mine.body.inbox.workspaces, [
          { workspaceId: own, conversations: [] },
        ]);
        assert.deepStrictEqual(mine.body.ads.workspaces, [
          { workspaceId: own, accounts: [], boosts: [] },
        ]);
        assert.deepStrictEqual(mine.body.assistant.workspaces, [{ workspaceId: own, days: [] }]);
        assert.deepStrictEqual(mine.body.agent.skills, []);
        assert.deepStrictEqual(mine.body.legal, { hold: { held: false, closedAt: null } });

        const theirs = yield* settledCopy(editor);
        assert.strictEqual(theirs.status, 200);
        // Only the post the editor wrote; the shared workspace's accounts stay the team's.
        assert.deepStrictEqual(textsOf(theirs.body), ["Synthetic post the editor wrote"]);
        assert.deepStrictEqual(theirs.body.socialAccounts.accounts, []);
        assert.deepStrictEqual(theirs.body.webhooks.workspaces, []);
        assert.deepStrictEqual(theirs.body.inbox.workspaces, []);
        assert.deepStrictEqual(theirs.body.ads.workspaces, []);
        assert.deepStrictEqual(theirs.body.assistant.workspaces, []);
        // Only what the editor did, never the lead's.
        assert.isTrue(
          theirs.body.auditLogs.entries.every((e: any) => e.actor.id === editor.userId),
        );
        // No secret.
        assert.notMatch(
          JSON.stringify(theirs.body),
          /"password":|accessToken|refreshToken|"secret"/u,
        );

        // Each copy is told to the account's address: one email per copy taken.
        const address = `${editorName}@example.test`;
        const copies = theirs.copies;
        const told = yield* until(mailsTo(address), (all) => all.length >= copies);
        assert.strictEqual(told.length, copies);
        assert.strictEqual(told[0]?.via, "web");
        yield* exported(editor);
        assert.strictEqual(
          (yield* until(mailsTo(address), (all) => all.length > copies)).length,
          copies + 1,
        );
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live("nobody without a session of their own gets a copy", () =>
    Effect.gen(function* () {
      const response = yield* HttpClient.execute(HttpClientRequest.get("/api/me/export")).pipe(
        Effect.orDie,
      );
      assert.strictEqual(response.status, 401);
    }).pipe(Effect.provide(served())),
  );
});

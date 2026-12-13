import { createHmac } from "node:crypto";
import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import type { Ask } from "peal-domain-publishing/Lookup/Ask";
import { LookupFailed, Lookups } from "peal-domain-publishing/Lookup/Lookups.external";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { linkIdOf } from "peal-domain-publishing/Review/Link.id";
import { windowOf } from "peal-domain-publishing/Review/VisitorWindow.aggregate";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { VisitorApi } from "peal-domain-publishing/VisitorApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import type { AnyAdapter, Grant, PlatformAdapter } from "../src/Platforms/Adapter.ts";
import { PlatformCalls } from "../src/Platforms/Calls.ts";
import { Unavailable } from "../src/Platforms/Refusal/Unavailable.ts";
import { Unusable } from "../src/Platforms/Refusal/Unusable.ts";
import { adaptersOf } from "../src/Platforms/Registry.ts";
import type { TikTokPosting } from "../src/Platforms/TikTok/TikTokCreator.ts";
import { LookupsLive } from "../src/Publishing/LookupsLive.ts";
import { browser, origin, secretOf, signUp } from "./accounts.ts";
import { ports } from "./support.ts";

// The publishing model's reads the composer and the review page use,
// through the server: a post checked without saving it, changed in one
// step while scheduled, copied, its review link opened by a visitor whose
// address the server digests, and a social account's platform asked
// through the account's gate. Synthetic ids, tokens and text only.

const salt = "synthetic-visitor-salt";

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    PEAL_VISITOR_SALT: salt,
    INDEX_DATABASE_URL: "postgres://unused",
  }),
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
    Layer.provideMerge(
      Layer.mergeAll(
        host.clients,
        VisitorApi.layerClientInProcess.pipe(Layer.provide(host.publishing)),
        ports([]),
      ),
    ),
    Layer.provide(settings),
  );
};

const post = <T>(path: string, headers: Record<string, string>, body: T) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(Effect.orDie);

const get = (path: string, headers: Record<string, string>) =>
  Effect.gen(function* () {
    const response = yield* HttpClient.execute(
      HttpClientRequest.get(path).pipe(HttpClientRequest.setHeaders(headers)),
    );
    const text = yield* response.text;

    const body: any = text === "" ? undefined : JSON.parse(text);
    return { status: response.status, body };
  }).pipe(Effect.orDie);

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const Connected = Schema.Struct({ socialAccountId: SocialAccountId });

describe("the composer's and the review page's reads, through the server", () => {
  it.live(
    "checked, changed while scheduled, copied, opened by a visitor, and its platform asked",
    () =>
      Effect.gen(function* () {
        const name = "reads";
        const owner = yield* signUp(name);
        const workspaceId = WorkspaceId.make(`ws-${name}`);
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic workspace", slug: Slug.make("reads-workspace") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const key = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
          "post:read",
          "post:create",
          "post:update",
          "post:schedule",
          "post:approve",
        ]);
        const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin };
        const connected = yield* post("/test/connect", headers, {
          workspaceId,
          platform: "mastodon",
          platformAccountId: "fake-reads",
          handle: "@reads@fake.invalid",
        });
        const connectedBody = yield* connected.json;
        const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(
          connectedBody,
        ).pipe(Effect.orDie);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        yield* waitFor(
          socialAccounts.Access.get(socialAccountId),
          (state) => state?._tag === "Connected",
        );

        const publishing = yield* PublishingApi.Client;
        const postId = PostId.make("post-reads");
        const targets = [{ targetId: PostTargetId.make("target-reads"), socialAccountId }];
        const utc = TimeZone.make("UTC");
        const now = yield* DateTime.now;
        const inAnHour = DateTime.add(now, { hours: 1 });

        // Checked without saving: every problem at once, nothing made.
        const verdict = yield* publishing.Validation(
          {
            postId,
            workspaceId,
            content: {
              parts: [
                { text: "x".repeat(501), media: [], delaySeconds: 0 },
                { text: " ", media: [], delaySeconds: 0 },
              ],
            },
            targets,
            when: { _tag: "Instant", at: inAnHour, timeZone: utc },
            queueId: null,
            allowDuplicate: false,
          },
          { headers },
        );
        assert.isFalse(verdict.sendable);
        assert.deepStrictEqual(verdict.emptyParts, [2]);
        assert.isTrue(verdict.violations.some((violation) => violation._tag === "textTooLong"));
        const missingPost = yield* publishing.Details.get(postId, { headers }).pipe(
          Effect.catchTag("PostNotFound", () => Effect.succeed(null)),
        );
        assert.strictEqual(missingPost, null);

        // Scheduled, then changed in one step: still scheduled, under a new revision.
        yield* publishing.SendPost(
          {
            postId,
            workspaceId,
            content: { parts: [{ text: "A synthetic post", media: [], delaySeconds: 0 }] },
            targets,
            when: { _tag: "Instant", at: inAnHour, timeZone: utc },
            queueId: null,
            allowDuplicate: false,
          },
          { headers, consistency: "strong" },
        );
        const revised = yield* publishing.RevisePost(
          {
            postId,
            workspaceId,
            content: { parts: [{ text: "A synthetic post, revised", media: [], delaySeconds: 0 }] },
            targets,
            when: { _tag: "Instant", at: DateTime.add(inAnHour, { hours: 1 }), timeZone: utc },
            queueId: null,
          },
          { headers, consistency: "strong" },
        );
        assert.deepStrictEqual(revised.reply, { status: "Scheduled", revision: 2 });

        // Copied: a draft of what it says now.
        const copyId = PostId.make("post-reads-copy");
        yield* publishing.CopyPost(
          { postId: copyId, fromPostId: postId, workspaceId },
          { headers, consistency: "strong" },
        );
        const copy = yield* waitFor(
          publishing.Details.get(copyId, { headers }),
          (state) => state?._tag === "Created",
        );
        assert.strictEqual(copy?._tag === "Created" && copy.status._tag, "Draft");
        assert.strictEqual(
          copy?._tag === "Created" && copy.content.parts[0]?.text,
          "A synthetic post, revised",
        );

        // A review link, listed for the post, and opened by a visitor by its token's digest.
        const token = "token-synthetic-reads";
        const linkId = linkIdOf(token);
        // Only the server draws a link (its route, in process): a member's own client has no `MakeLink`.
        assert.isFalse("MakeLink" in publishing);
        const internal = yield* PublishingInternalApi.Client;
        yield* internal.MakeLink(
          { linkId, postId, access: "comment", lifetimeHours: null },
          { headers, consistency: "strong" },
        );
        const listed = yield* waitFor(
          publishing.PostLinkList.get(postId, { headers }),
          (state) => (state?.links.length ?? 0) === 1,
        );
        assert.strictEqual(listed?.links[0]?.linkId, linkId);
        const visitors = yield* VisitorApi.Client;
        const visited = yield* visitors.Visit(
          { linkId },
          { headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } },
        );
        assert.strictEqual(visited.postId, postId);
        assert.strictEqual(visited.status, "Scheduled");
        assert.strictEqual(visited.content.parts[0]?.text, "A synthetic post, revised");
        assert.strictEqual(
          visited.addressDigest,
          createHmac("sha256", salt).update("203.0.113.7").digest("hex"),
        );
        const visitedAt = yield* DateTime.now;
        assert.strictEqual(visited.window, windowOf(visitedAt));
        const unknown = yield* visitors
          .Visit({ linkId: linkIdOf("token-synthetic-never-made") }, {})
          .pipe(Effect.flip);
        assert.strictEqual(unknown._tag, "LinkNotFound");

        // The platform asked: Mastodon restricts nothing, and has no Pinterest boards.
        const restrictions = yield* publishing.Lookup(
          { socialAccountId, ask: { _tag: "Restrictions" } },
          { headers },
        );
        assert.deepStrictEqual(restrictions, {
          _tag: "Restrictions",
          restrictions: [],
          blocked: null,
        });
        const boards = yield* publishing
          .Lookup({ socialAccountId, ask: { _tag: "PinterestBoards", cursor: null } }, { headers })
          .pipe(Effect.flip);
        assert.strictEqual(boards._tag, "LookupFailed");
      }).pipe(Effect.provide(served())),
    120_000,
  );
});

describe("the platforms' lookups, through the account's gate", () => {
  const account = SocialAccountId.make("social-account-synthetic");
  const ready: TikTokPosting = {
    _tag: "ready",
    creator: {
      avatarUrl: null,
      nickname: "Synthetic",
      username: "synthetic",
      privacyLevels: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
      commentDisabled: true,
      duetDisabled: false,
      stitchDisabled: false,
      maxVideoDurationMs: 600_000,
    },
  };
  const unusedAdapter = {
    capabilities: { server: false, threads: false, maxMedia: 1, lookUp: false },
    signIn: {
      _tag: "Redirect" as const,
      start: () => Effect.die(new Error("unused in PublishingReads test")),
      complete: () => Effect.die(new Error("unused in PublishingReads test")),
    },
    publish: () => Effect.die(new Error("unused in PublishingReads test")),
    resume: () => Effect.die(new Error("unused in PublishingReads test")),
  };
  const tiktok = (posting: TikTokPosting): AnyAdapter =>
    ({
      ...unusedAdapter,
      platform: "tiktok",
      takesPhotos: false,
      creator: () => Effect.succeed(posting),
    }) as PlatformAdapter & {
      readonly takesPhotos: boolean;
      readonly creator: () => Effect.Effect<TikTokPosting>;
    };
  const pinterest: PlatformAdapter & {
    readonly lookup: (
      grant: Grant,
      ask: { readonly _tag: string },
    ) => Effect.Effect<
      | {
          readonly _tag: "PinterestBoards";
          readonly boards: ReadonlyArray<{
            readonly id: string;
            readonly name: string;
            readonly privacy: null;
          }>;
          readonly cursor: null;
        }
      | undefined
    >;
  } = {
    ...unusedAdapter,
    platform: "pinterest",
    lookup: (_, ask) =>
      Effect.succeed(
        ask._tag === "PinterestBoards"
          ? {
              _tag: "PinterestBoards" as const,
              boards: [{ id: "1", name: "Board", privacy: null }],
              cursor: null,
            }
          : undefined,
      ),
  };
  /** A gate that hands every call a synthetic grant, or refuses as told. */
  const gate = (refusal?: Unusable | Unavailable) =>
    Layer.succeed(
      PlatformCalls,
      PlatformCalls.of({
        through: () => Effect.die("not used"),
        withToken: (socialAccountId, use) =>
          refusal === undefined
            ? use(
                {
                  socialAccountId,
                  secret: { accessToken: "synthetic-token", refreshToken: null },
                } as Grant,
                {} as never,
              )
            : Effect.fail(refusal),
      }),
    );
  const look = (
    platform: "tiktok" | "pinterest" | "mastodon",
    ask: Ask,
    refusal?: Unusable | Unavailable,
  ) =>
    Effect.gen(function* () {
      const lookups = yield* Lookups;
      return yield* lookups.look({
        workspaceId: WorkspaceId.make("ws-synthetic"),
        socialAccountId: account,
        platform,
        ask,
      });
    }).pipe(
      Effect.provide([
        LookupsLive.pipe(
          Layer.provide(Layer.mergeAll(gate(refusal), adaptersOf([tiktok(ready), pinterest]))),
        ),
        RuntimeContext.phantom,
      ]),
    );

  it.effect("TikTok's creator, and what their settings restrict, come from its adapter", () =>
    Effect.gen(function* () {
      const creator = yield* look("tiktok", { _tag: "TikTokCreator" });
      assert.strictEqual(creator._tag === "TikTokCreator" && creator.posting._tag, "Ready");
      const restricted = yield* look("tiktok", { _tag: "Restrictions" });
      assert.deepStrictEqual(restricted, {
        _tag: "Restrictions",
        restrictions: [
          {
            _tag: "OptionValues",
            field: "privacyLevel",
            values: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
          },
          { _tag: "OptionFixed", field: "disableComment", value: true },
          { _tag: "VideoDuration", maximumMs: 600_000 },
        ],
        blocked: null,
      });
    }),
  );

  it.effect("the gate's refusals are the model's: a reconnect, no answer", () =>
    Effect.gen(function* () {
      const reconnect = yield* look(
        "tiktok",
        { _tag: "TikTokCreator" },
        Unusable.make({ reason: "reconnectNeeded" }),
      ).pipe(Effect.flip);
      assert.deepStrictEqual(reconnect, LookupFailed.make({ reason: "reconnectNeeded" }));
      const silent = yield* look(
        "pinterest",
        { _tag: "PinterestBoards", cursor: null },
        Unavailable.make({ code: "synthetic" }),
      ).pipe(Effect.flip);
      assert.deepStrictEqual(silent, LookupFailed.make({ reason: "unavailable" }));
    }),
  );
});

describe("the public API's lookups", () => {
  it.live(
    "lists a social account's lookups by its platform, refuses a name or an input it does not have, and a TikTok read of another platform's",
    () =>
      Effect.gen(function* () {
        const name = "lookups";
        const owner = yield* signUp(name);
        const workspaceId = WorkspaceId.make(`ws-${name}`);
        yield* (yield* AccessApi.Client)
          .CreateWorkspace(
            { workspaceId, name: "Synthetic workspace", slug: Slug.make("lookups-workspace") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const key = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
          "post:read",
          "post:create",
        ]);
        const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin };
        const connect = (platform: string, id: string) =>
          Effect.gen(function* () {
            const connected = yield* post("/test/connect", headers, {
              workspaceId,
              platform,
              platformAccountId: id,
              handle: `@${id}`,
            });
            const connectedBody = yield* connected.json;
            const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(
              connectedBody,
            ).pipe(Effect.orDie);
            yield* waitFor(
              (yield* SocialAccountsInternalApi.Client).Access.get(socialAccountId),
              (state) => state?._tag === "Connected",
            );

            return socialAccountId;
          });
        const pinterest = yield* connect("pinterest", "fake-lookups-pinterest");
        const mastodon = yield* connect("mastodon", "fake-lookups-mastodon");
        const at = (id: string, rest: string) => `/api/v1/social-accounts/${id}/${rest}`;

        // Listed by the account's platform: Pinterest's two, none for Mastodon.
        const listed = yield* waitFor(
          get(at(pinterest, "lookups"), headers),
          (answer) => answer.status === 200,
        );
        assert.deepStrictEqual(
          listed.body.items.map((lookup: { name: string }) => lookup.name),
          ["pinterestBoards", "pinterestBoardSections"],
        );
        assert.deepStrictEqual((yield* get(at(mastodon, "lookups"), headers)).body, { items: [] });

        // A name the platform has not, an input field the lookup does not take, one it needs: refused before the platform is asked.
        const otherName = yield* get(at(pinterest, "lookups/youtubePlaylists"), headers);
        assert.strictEqual(otherName.status, 404);
        assert.strictEqual(otherName.body._tag, "LookupNotFound");
        const extra = yield* get(
          at(pinterest, "lookups/pinterestBoards?vanityName=synthetic"),
          headers,
        );
        assert.strictEqual(extra.status, 422);
        assert.deepStrictEqual(
          [extra.body._tag, extra.body.field],
          ["LookupInputInvalid", "vanityName"],
        );
        const missing = yield* get(at(pinterest, "lookups/pinterestBoardSections"), headers);
        assert.deepStrictEqual([missing.status, missing.body.field], [422, "boardId"]);
        const badBoard = yield* get(
          at(pinterest, "lookups/pinterestBoardSections?boardId=not-digits"),
          headers,
        );
        assert.strictEqual(badBoard.status, 400);

        // The TikTok creator of an account that is not TikTok's, and an account the workspace has not.
        const notTikTok = yield* get(at(mastodon, "tiktok-creator"), headers);
        assert.deepStrictEqual(
          [notTikTok.status, notTikTok.body._tag],
          [404, "SocialAccountNotFound"],
        );
        const stranger = yield* get(at("social-account-stranger", "lookups"), headers);
        assert.deepStrictEqual(
          [stranger.status, stranger.body._tag],
          [404, "SocialAccountNotFound"],
        );
      }).pipe(Effect.provide(served())),
    120_000,
  );
});

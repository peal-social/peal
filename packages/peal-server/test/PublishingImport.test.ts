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
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { importIdOf } from "peal-domain-publishing/Import/Import.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp } from "./accounts.ts";
import { ports } from "./support.ts";

// A CSV import through the server: the file checked without importing it,
// then imported under its key, each row sent as the member and followed to
// its outcome, and the same file sent again answered as the first time.
// The model is the one reader of the file. Synthetic ids and text only.

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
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
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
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

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const Connected = Schema.Struct({ socialAccountId: SocialAccountId });

describe("a CSV import, through the server", () => {
  it.live(
    "checked, imported row by row as the member, and answered again under its key",
    () =>
      Effect.gen(function* () {
        const name = "import";
        const owner = yield* signUp(name);
        const workspaceId = WorkspaceId.make(`ws-${name}`);
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic workspace", slug: Slug.make("import-workspace") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const key = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
          "post:read",
          "post:create",
          "post:schedule",
        ]);
        const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin };
        const connected = yield* post("/test/connect", headers, {
          workspaceId,
          platform: "mastodon",
          platformAccountId: "fake-import",
          handle: "@import@fake.invalid",
        });
        const body = yield* connected.json;
        const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(body).pipe(
          Effect.orDie,
        );
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        yield* waitFor(
          socialAccounts.Access.get(socialAccountId),
          (state) => state?._tag === "Connected",
        );

        const publishing = yield* PublishingApi.Client;
        const now = yield* DateTime.now;
        const at = DateTime.formatIso(DateTime.add(now, { days: 2 }));
        const csv = [
          "text,social_accounts,at",
          `First synthetic post,${socialAccountId},${at}`,
          `Second synthetic post,social-account-stranger,${at}`,
        ].join("\n");
        const importKey = "import-key-synthetic";
        const options = { headers };

        // The dry run: every row answered, nothing made.
        const checked = yield* publishing
          .CheckImport({ workspaceId, importKey, csv }, options)
          .pipe(Effect.orDie);
        assert.strictEqual(checked.importId, importIdOf(workspaceId, importKey));
        assert.deepStrictEqual(
          checked.rows.map((row) => (row._tag === "Read" ? row.verdict.sendable : row._tag)),
          [true, false],
        );

        // The import: accepted whole, then each row followed to its outcome.
        const imported = yield* publishing
          .ImportPosts(
            { workspaceId, importKey, csv },
            { ...options, commandId: `import:${importKey}`, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        assert.deepStrictEqual(imported.reply, { importId: checked.importId, rows: 2 });
        const progress = yield* waitFor(
          publishing.ImportProgress.get(checked.importId, options),
          (state) => state?._tag === "Accepted" && state.done,
        );
        assert.strictEqual(progress?._tag, "Accepted");
        if (progress?._tag !== "Accepted") return;
        const [first, second] = progress.outcomes;
        assert.strictEqual(first?._tag, "Sent");
        assert.strictEqual(second?._tag, "Refused");
        if (second?._tag === "Refused")
          assert.strictEqual(second.rejection._tag, "UnknownSocialAccounts");
        if (first?._tag === "Sent") {
          const made = yield* publishing.Details.get(first.postId, options).pipe(Effect.orDie);
          assert.strictEqual(made?._tag === "Created" ? made.status._tag : made?._tag, "Scheduled");
        }

        // The same file under the same key is answered as the first time; another is refused.
        const again = yield* publishing
          .ImportPosts({ workspaceId, importKey, csv }, { ...options, consistency: "strong" })
          .pipe(Effect.orDie);
        assert.deepStrictEqual(again.reply, imported.reply);
        const other = yield* publishing
          .ImportPosts(
            { workspaceId, importKey, csv: `${csv}\n` },
            { ...options, consistency: "strong" },
          )
          .pipe(Effect.flip, Effect.orDie);
        assert.strictEqual(other._tag, "ImportKeyReused");
      }).pipe(Effect.provide(served())),
    { timeout: 60_000 },
  );
});

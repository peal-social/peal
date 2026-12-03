import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import type { Reached } from "../../src/Platforms/Adapter.ts";
import { atSurface } from "../../src/Public/Domain.ts";
import { connectReached } from "../../src/SocialAccounts/Connect.ts";
import { tokenCipherOf } from "../../src/SocialAccounts/TokenCipher.ts";
import { MemoryTokenRows } from "../../src/SocialAccounts/TokenRows.ts";
import { TokenVault, TokenVaultLive } from "../../src/SocialAccounts/TokenVault.ts";
import { browser, origin, secretOf, signUp, slugOf } from "../accounts.ts";
import { ports } from "../support.ts";

// Connecting an account again through a sign-in that reached another
// platform account: refused before the set is kept, so no call made
// through the gate meanwhile could use it (the vault answers its newest
// set). Synthetic people, accounts and tokens only.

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
        ConfigProvider.fromUnknown({ AUTH_REQUIRE_EMAIL_VERIFICATION: "false" }),
      ),
    ),
  );
};

const keyring = `k1:${Buffer.alloc(32, 9).toString("base64")}`;

const reached = (platformAccountId: string): Reached => ({
  platformAccountId,
  handle: `@synthetic-${platformAccountId}`,
  displayName: null,
  avatarUrl: null,
  secret: {
    accessToken: `synthetic-token-${platformAccountId}`,
    refreshToken: null,
    account: { id: platformAccountId, server: null },
  },
  lifetime: { _tag: "Lasting" },
  scopes: ["write:statuses"],
});

describe("connecting an account again", () => {
  it.live(
    "refuses a sign-in that reached another platform account before keeping its set",
    () =>
      Effect.gen(function* () {
        const owner = yield* signUp("reconnect-other");
        const workspaceId = WorkspaceId.make("ws-reconnect-other");
        yield* (yield* AccessApi.Client)
          .CreateWorkspace(
            {
              workspaceId,
              name: "Synthetic reconnecting workspace",
              slug: slugOf("reconnect-other"),
            },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const key = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
        ]);
        const headers = atSurface(
          "api",
          Headers.fromInput({
            authorization: `Bearer ${key}`,
            "peal-workspace": workspaceId,
            origin,
          }),
        );
        const client = yield* SocialAccountsInternalApi.Client;
        const vault = yield* TokenVault;
        // Every set kept, by the platform account it reaches.
        const kept: Array<string> = [];
        const recording = TokenVault.of({
          ...vault,
          save: (accountId, platform, secret, source) =>
            Effect.sync(() => kept.push(secret.account?.id ?? "")).pipe(
              Effect.andThen(vault.save(accountId, platform, secret, source)),
            ),
        });
        const destination = { workspaceId, platform: "mastodon" as const, login: null };
        const accountId = yield* connectReached(
          client,
          headers,
          { ...destination, accountId: null },
          reached("111"),
        ).pipe(Effect.provideService(TokenVault, recording));
        assert.deepStrictEqual(kept, ["111"]);
        // Once billing found it a place: only a connected account is connected again.
        yield* client.Access.get(accountId, { atLeast: [] }).pipe(
          Effect.repeat({
            schedule: Schedule.spaced("50 millis"),
            until: (access) => access?._tag === "Connected",
            times: 200,
          }),
        );

        const refused = yield* connectReached(
          client,
          headers,
          { ...destination, accountId },
          reached("222"),
        ).pipe(Effect.provideService(TokenVault, recording), Effect.flip);
        assert.strictEqual(refused._tag, "ReconnectMismatch");
        // Never kept, not even for a moment: the gate reads the newest set.
        assert.deepStrictEqual(kept, ["111"]);
        const current = yield* vault.current(accountId);
        assert.strictEqual(
          current._tag === "Some" ? current.value.secret.account?.id : null,
          "111",
        );

        // The same platform account is connected again.
        yield* connectReached(client, headers, { ...destination, accountId }, reached("111")).pipe(
          Effect.provideService(TokenVault, recording),
        );
        assert.deepStrictEqual(kept, ["111", "111"]);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TokenVaultLive.pipe(
              Layer.provide(Layer.mergeAll(MemoryTokenRows, tokenCipherOf(keyring))),
            ),
            served(),
          ),
        ),
      ),
    30_000,
  );
});

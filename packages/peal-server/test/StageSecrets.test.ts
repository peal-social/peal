import { randomBytes } from "node:crypto";
import { assert, describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { budgetOf } from "../src/Docker/Memory.ts";
import { boundSettingNames } from "../src/Docker/RunnerSettings.ts";
import { localSecrets, settingsOf } from "../src/Docker/Settings.ts";
import {
  blueskyClientKeysOf,
  placeholderOf,
  stageSecrets,
  tokenKeysOf,
  whileDeploying,
} from "../src/Docker/StageSecrets.ts";
import { digestKeyOf } from "../src/Inbox/InboxSettings.ts";
import { blueskySettings } from "../src/Platforms/Bluesky/BlueskySettings.ts";
import { linkSecretOr } from "../src/PublicUrl.ts";
import { TokenCipher, tokenCipherOf } from "../src/SocialAccounts/TokenCipher.ts";

// What a server's stage makes of its own secrets: one generated value per
// setting, in the form the server reads, bound onto every process.

const hex = () => randomBytes(32).toString("hex");

describe("a server's stage's own secrets", () => {
  it("are every secret no outside service issues", () => {
    expect(stageSecrets.map((secret) => secret.name).toSorted()).toEqual(
      [
        "BETTER_AUTH_SECRET",
        "BLUESKY_CLIENT_KEYS",
        "PEAL_ACCESS_ROOT_KEY",
        "PEAL_BILLING_ROOT_KEY",
        "PEAL_INBOX_DIGEST_KEY",
        "PEAL_LEGAL_ROOT_KEY",
        "PEAL_RECEIPT_KEY",
        "PEAL_TOKEN_KEYS",
        "PEAL_VISITOR_SALT",
      ].toSorted(),
    );
    // One random each: two settings never share their bytes.
    expect(new Set(stageSecrets.map((secret) => secret.random)).size).toBe(stageSecrets.length);
  });

  it.each(["sandbox", "production"])("are bound onto the %s stage's processes", (stage) => {
    const bound = new Set(boundSettingNames(stage));
    expect(stageSecrets.map((secret) => secret.name).filter((name) => !bound.has(name))).toEqual(
      [],
    );
  });

  it.effect("give a token keyring the cipher reads, and that seals and opens", () =>
    Effect.gen(function* () {
      const keyring = tokenKeysOf(hex());
      const sealedAndOpened = yield* Effect.gen(function* () {
        const cipher = yield* TokenCipher;
        const sealed = yield* cipher.seal("synthetic-token", "context");
        return yield* cipher.open(sealed, "context");
      }).pipe(Effect.provide(tokenCipherOf(keyring)), Effect.exit);
      assert.isTrue(Exit.isSuccess(sealedAndOpened) && sealedAndOpened.value === "synthetic-token");
    }),
  );

  it.effect("give Bluesky a client key it reads, on a public address", () =>
    Effect.gen(function* () {
      const settings = yield* blueskySettings.pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              BLUESKY_CLIENT_KEYS: blueskyClientKeysOf(hex()),
              PUBLIC_URL: "https://sandbox.peal.test",
            }),
          ),
        ),
        Effect.exit,
      );
      assert.isTrue(Exit.isSuccess(settings) && settings.value.oauth?.mode._tag === "confidential");
    }),
  );

  // A deploy reads the server's settings while it builds the Api (Alchemy
  // binds what it reads), but a generated value is an Output, known only
  // once applied: without a stand-in, the checks that refuse a public
  // address without its secret refused every server's stage.
  const publicAddress = ConfigProvider.layer(
    ConfigProvider.fromUnknown({ PUBLIC_URL: "https://sandbox.peal.test" }),
  );
  const linkSecret = linkSecretOr(Redacted.make("synthetic-public-fallback"));

  it.effect("are refused unset on a public address, outside a deploy's evaluation", () =>
    Effect.gen(function* () {
      assert.isTrue(
        Exit.isFailure(yield* digestKeyOf.pipe(Effect.provide(publicAddress), Effect.exit)),
      );
      assert.isTrue(
        Exit.isFailure(yield* linkSecret.pipe(Effect.provide(publicAddress), Effect.exit)),
      );
    }),
  );

  it.effect(
    "stand in, while a deploy builds the Api, for each one the stack generates, so its checks pass",
    () =>
      Effect.gen(function* () {
        const digestKey = yield* digestKeyOf.pipe(
          whileDeploying(stageSecrets),
          Effect.provide(publicAddress),
          Effect.exit,
        );
        const secret = yield* linkSecret.pipe(
          whileDeploying(stageSecrets),
          Effect.provide(publicAddress),
          Effect.exit,
        );
        assert.isTrue(Exit.isSuccess(digestKey) && Exit.isSuccess(secret));
        const bluesky = yield* blueskySettings.pipe(
          whileDeploying(stageSecrets),
          Effect.provide(publicAddress),
          Effect.exit,
        );
        assert.isTrue(Exit.isSuccess(bluesky) && bluesky.value.oauth?.mode._tag === "confidential");
      }),
  );

  it.effect("stand in only for those generated: a setting the operator gave is read as given", () =>
    Effect.gen(function* () {
      const given = ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          PUBLIC_URL: "https://sandbox.peal.test",
          PEAL_INBOX_DIGEST_KEY: "synthetic-given",
        }),
      );
      const digestKey = yield* digestKeyOf.pipe(
        whileDeploying(stageSecrets),
        Effect.provide(given),
      );
      assert.strictEqual(Redacted.value(digestKey), "synthetic-given");
      const none = yield* digestKeyOf.pipe(
        whileDeploying([]),
        Effect.provide(publicAddress),
        Effect.exit,
      );
      assert.isTrue(Exit.isFailure(none));
    }),
  );

  it("stand in with values of each secret's own form, never a generated one", () => {
    const token = stageSecrets.find((secret) => secret.name === "PEAL_TOKEN_KEYS");
    expect(token && placeholderOf(token)).toMatch(/^stage-1:/);
    expect(new Set(stageSecrets.map(placeholderOf)).size).toBe(stageSecrets.length);
  });

  it("leave a developer's stage its own synthetic ones, the Api's and the runners' alike", () => {
    const local = localSecrets("live_synthetic_checkout");
    for (const name of [
      "PEAL_TOKEN_KEYS",
      "PEAL_VISITOR_SALT",
      "BETTER_AUTH_SECRET",
      "PEAL_LEGAL_ROOT_KEY",
      "PEAL_BILLING_ROOT_KEY",
      "PEAL_ACCESS_ROOT_KEY",
    ]) {
      expect(local[name]).toBeDefined();
    }
  });
});

describe("the fronts on a server's stage", () => {
  it("run the web app, the site and the static docs on the sandbox, within its share of its 4 GB server", () => {
    const sandbox = settingsOf("sandbox");
    expect(sandbox.web).toBe(true);
    expect(sandbox.site).toBe(true);
    expect(sandbox.docs).toBe("static");
    expect(budgetOf(sandbox, 4096).stack).toBeLessThanOrEqual(3072);
  });

  it("run all four in production", () => {
    const production = settingsOf("production");
    expect([production.web, production.site, production.blog, production.docs]).toEqual([
      true,
      true,
      true,
      "server",
    ]);
  });
});

import { randomBytes } from "node:crypto";
import { assert, describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { stackBudget } from "../src/Docker/Memory.ts";
import { boundSettingNames } from "../src/Docker/RunnerSettings.ts";
import { localSecrets, settingsOf } from "../src/Docker/Settings.ts";
import { blueskyClientKeysOf, stageSecrets, tokenKeysOf } from "../src/Docker/StageSecrets.ts";
import { blueskySettings } from "../src/Platforms/Bluesky/BlueskySettings.ts";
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
        "PEAL_TOKEN_KEYS",
        "PEAL_VISITOR_SALT",
      ].toSorted(),
    );
    // One random each: two settings never share their bytes.
    expect(new Set(stageSecrets.map((secret) => secret.random)).size).toBe(stageSecrets.length);
  });

  it.each(["sandbox", "production"])("are bound onto the %s stage's processes", (stage) => {
    const bound = new Set(boundSettingNames(stage));
    expect(stageSecrets.map((secret) => secret.name).filter((name) => !bound.has(name))).toEqual([]);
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

  it("leave a developer's stage its own synthetic ones, the Api's and the runners' alike", () => {
    const local = localSecrets("live_synthetic_checkout");
    for (const name of ["PEAL_TOKEN_KEYS", "PEAL_VISITOR_SALT", "BETTER_AUTH_SECRET", "PEAL_LEGAL_ROOT_KEY", "PEAL_BILLING_ROOT_KEY", "PEAL_ACCESS_ROOT_KEY"]) {
      expect(local[name]).toBeDefined();
    }
  });
});

describe("the fronts on a server's stage", () => {
  it("run the web app, the site and the docs on the sandbox, within its share of its 4 GB server", () => {
    const sandbox = settingsOf("sandbox");
    expect(sandbox.web).toBe(true);
    expect(sandbox.site).toBe(true);
    expect(sandbox.docs).toBe("static");
    expect(stackBudget(sandbox)).toBeLessThanOrEqual(3072);
  });

  it("run all four in production", () => {
    const production = settingsOf("production");
    expect([production.web, production.site, production.blog, production.docs]).toEqual([true, true, true, "server"]);
  });
});

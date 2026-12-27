import { createHmac } from "node:crypto";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import type { TestBrowser } from "./identity-harness.ts";
import { makeIdentityApp, PASSWORD, readJson } from "./identity-harness.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

const EnrolBody = Schema.Struct({
  backupCodes: Schema.Array(Schema.String),
  totpURI: Schema.String,
});

const SignInBody = Schema.Struct({ twoFactorRedirect: Schema.optional(Schema.Boolean) });

const totp = (uri: string): string => {
  const secret = new URL(uri).searchParams.get("secret") ?? "";
  const bits = Array.from(secret)
    .map((ch) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/gu) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const code = mac.readUInt32BE((mac.at(-1) ?? 0) & 0x0f) & 0x7fffffff;

  return String(code % 1_000_000).padStart(6, "0");
};

const makeTwoFactorAccount = Effect.fn(function* (
  options: Parameters<typeof makeIdentityApp>[0] = {},
) {
  const app = yield* makeIdentityApp(options);

  return yield* Effect.promise(async () => {
    const email = "second-factor@elsewhere.example";
    const account = await app.signUp(email);
    const enrolled = await readJson(
      await account.browser.send("/api/auth/two-factor/enable", { body: { password: PASSWORD } }),
      EnrolBody,
    );
    const code = () => totp(enrolled.totpURI);
    const confirm = await account.browser.send("/api/auth/two-factor/verify-totp", {
      body: { code: code() },
    });
    expect(confirm.status).toBe(200);

    /** Signs in with the password and says whether Peal asks for a code. */
    const askedForCode = async (browser: TestBrowser) => {
      await browser.send("/api/auth/sign-out", { body: {} });
      const response = await browser.send("/api/auth/sign-in/email", {
        body: { email, password: PASSWORD },
      });
      expect(response.status).toBe(200);

      return (await readJson(response, SignInBody)).twoFactorRedirect === true;
    };
    const signInWithCode = async (trustDevice: boolean | undefined) => {
      const browser = app.newBrowser();
      expect(await askedForCode(browser)).toBe(true);
      const response = await browser.send("/api/auth/two-factor/verify-totp", {
        body: { code: code(), ...(trustDevice !== undefined ? { trustDevice } : {}) },
      });
      expect(response.status).toBe(200);

      return browser;
    };
    const secondFactor = async (browser: TestBrowser) => {
      const actor = await app.actorOf(browser);

      return actor._tag === "Person" || actor._tag === "Member"
        ? actor.via._tag === "Session" && actor.via.secondFactor
        : null;
    };

    return { account, app, askedForCode, code, email, secondFactor, signInWithCode };
  });
});

const twoFactorAccount = makeTwoFactorAccount();

const runSql = (url: string, statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    yield* sql.unsafe(statement);
  }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(url), 1)), Effect.orDie);

/** A database of its own, so a test can put it back to how an earlier version left it. */
const ownDatabase = Effect.acquireRelease(
  Effect.gen(function* () {
    const name = `t_upgrade_${crypto.randomUUID().slice(0, 8)}`;
    yield* runSql(postgresUrl, `CREATE DATABASE ${name}`);
    const url = new URL(postgresUrl);
    url.pathname = `/${name}`;

    return { name, url: url.href };
  }),
  ({ name }) => runSql(postgresUrl, `DROP DATABASE ${name} WITH (FORCE)`),
);

describe("Trusted browsers", () => {
  it.live("asks for a code at every sign-in unless the browser was trusted", () =>
    Effect.gen(function* () {
      const { askedForCode, signInWithCode } = yield* twoFactorAccount;
      yield* Effect.promise(async () => {
        expect(await askedForCode(await signInWithCode(undefined))).toBe(true);
        expect(await askedForCode(await signInWithCode(false))).toBe(true);
        expect(await askedForCode(await signInWithCode(true))).toBe(false);
      });
    }).pipe(Effect.scoped),
  );

  it.live("forgets every trusted browser when sessions are revoked or the password changes", () =>
    Effect.gen(function* () {
      const { account, askedForCode, code, signInWithCode } = yield* twoFactorAccount;
      yield* Effect.promise(async () => {
        const revokeOthers = () =>
          account.browser.send("/api/auth/revoke-other-sessions", { body: {} });

        const first = await signInWithCode(true);
        expect((await revokeOthers()).status).toBe(200);
        expect(await askedForCode(first)).toBe(true);

        const second = await signInWithCode(true);
        const wrong = await account.browser.send("/api/auth/change-password", {
          body: { currentPassword: "NotThePassword!1", newPassword: PASSWORD },
        });
        expect(wrong.status).toBe(400);
        expect(await askedForCode(second)).toBe(false);
        const changed = await account.browser.send("/api/auth/change-password", {
          body: { currentPassword: PASSWORD, newPassword: PASSWORD },
        });
        expect(changed.status).toBe(200);
        expect(await askedForCode(second)).toBe(true);

        const third = await signInWithCode(true);
        const revokedAll = await account.browser.send("/api/auth/revoke-sessions", { body: {} });
        expect(revokedAll.status).toBe(200);
        expect(await askedForCode(third)).toBe(true);
        expect(code()).toHaveLength(6);
      });
    }).pipe(Effect.scoped),
  );
});

describe("Second factor on a session", () => {
  it.live("is recorded only for sessions where a code was entered", () =>
    Effect.gen(function* () {
      const { account, app, askedForCode, email, secondFactor, signInWithCode } =
        yield* twoFactorAccount;
      yield* Effect.promise(async () => {
        expect(await secondFactor(account.browser)).toBe(true);
        const trusted = await signInWithCode(true);
        expect(await secondFactor(trusted)).toBe(true);
        expect(await askedForCode(trusted)).toBe(false);
        expect(await secondFactor(trusted)).toBe(false);

        // A verification link signs the person in without asking for a code.
        const inbox = account.browser;
        await app.openVerificationMail(email, inbox);
        expect((await inbox.session()).user?.emailVerified).toBe(true);
        expect(await secondFactor(inbox)).toBe(false);
      });
    }).pipe(Effect.scoped),
  );
});

describe.skipIf(postgresUrl.length === 0)("Trusted browsers after an update", () => {
  it.live(
    "forgets browsers an earlier version trusted without asking, once",
    () =>
      Effect.gen(function* () {
        const database = yield* ownDatabase;
        const { askedForCode, signInWithCode } = yield* makeTwoFactorAccount({
          postgresUrl: database.url,
        });
        const trustedBefore = yield* Effect.promise(() => signInWithCode(true));
        yield* runSql(database.url, `ALTER TABLE "session" DROP COLUMN "secondFactorVerified"`);

        const start = Effect.scoped(makeIdentityApp({ postgresUrl: database.url }));
        yield* start;
        const chosen = yield* Effect.promise(async () => {
          expect(await askedForCode(trustedBefore)).toBe(true);

          return await signInWithCode(true);
        });
        yield* start;
        yield* Effect.promise(async () => {
          expect(await askedForCode(chosen)).toBe(false);
        });
      }).pipe(Effect.scoped),
    30_000,
  );
});

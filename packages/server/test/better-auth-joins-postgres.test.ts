import { createHmac } from "node:crypto";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { MailerMemory } from "../src/mail/Mailer.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const API_URL = "https://api.peal.example";
const APP_URL = "https://app.peal.example";
const PASSWORD = "SyntheticPassword!2026";
const POSTGRES_MAX_IDENTIFIER_BYTES = 63;

const EnrolTwoFactorBody = Schema.Struct({
  backupCodes: Schema.Array(Schema.String),
  totpURI: Schema.String,
});

const ConstraintNameRow = Schema.Struct({
  conname: Schema.String,
});

const generateTotpCode = (uri: string): string => {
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

const extractCookieHeader = (
  response: Response,
  existing = new Map<string, string>(),
): Map<string, string> => {
  const cookies = new Map(existing);
  for (const line of response.headers.getSetCookie()) {
    const [pair = "", ...attributes] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (value.length === 0 || attributes.some((attr) => /^\s*max-age=0$/iu.test(attr))) {
      cookies.delete(name);
    } else {
      cookies.set(name, value);
    }
  }

  return cookies;
};

const toCookieHeader = (cookies: ReadonlyMap<string, string>): string =>
  Array.from(cookies.entries(), ([name, value]) => `${name}=${value}`).join("; ");

interface SqlRecorder {
  readonly queries: string[];
  reserveCount: number;
  readonly reset: () => void;
}

const makeSqlRecorder = (): SqlRecorder => {
  const queries: string[] = [];
  const recorder: SqlRecorder = {
    queries,
    reserveCount: 0,
    reset: () => {
      queries.length = 0;
      recorder.reserveCount = 0;
    },
  };

  return recorder;
};

const instrumentSqlClient = (sql: SqlClient, recorder: SqlRecorder): SqlClient => {
  const originalUnsafe = sql.unsafe.bind(sql);
  const originalReserve = sql.reserve;
  const unsafe: SqlClient["unsafe"] = (query, values) => {
    recorder.queries.push(query);

    return originalUnsafe(query, values);
  };
  const reserve: SqlClient["reserve"] = Effect.tap(originalReserve, () =>
    Effect.sync(() => {
      recorder.reserveCount += 1;
    }),
  );

  return Object.assign(sql.withoutTransforms(), { reserve, unsafe });
};

const makeLiveAuthFixture = (dbUrl: string) =>
  Effect.gen(function* () {
    const recorder = makeSqlRecorder();
    const sqlContext = yield* Layer.build(makePostgresSqlLayer(Redacted.make(dbUrl), 4));
    const rawSql = Context.get(sqlContext, SqlClient);

    const instrumentedSqlLayer = Layer.succeed(SqlClient, instrumentSqlClient(rawSql, recorder));
    const baseInfra = Layer.mergeAll(
      ServerConfigTest({
        apiUrl: API_URL,
        appUrl: APP_URL,
        billingEnabled: false,
      }),
      instrumentedSqlLayer,
      OperationalStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
    );
    const authContext = yield* Layer.build(PealBetterAuthLive.pipe(Layer.provide(baseInfra)));
    const authService = Context.get(authContext, PealBetterAuth);

    const sendAuth = async (
      path: string,
      cookies: ReadonlyMap<string, string>,
      body?: Schema.Json,
    ) => {
      const headers = new globalThis.Headers({ origin: APP_URL });
      const cookieHeader = toCookieHeader(cookies);
      if (cookieHeader.length > 0) {
        headers.set("cookie", cookieHeader);
      }
      if (body !== undefined) {
        headers.set("content-type", "application/json");
      }

      const response = await authService.handler(
        new Request(`${API_URL}${path}`, {
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          headers,
          method: body !== undefined ? "POST" : "GET",
        }),
      );

      return {
        cookies: extractCookieHeader(response, new Map(cookies)),
        response,
      };
    };

    return { authService, rawSql, recorder, sendAuth };
  });

describe.skipIf(postgresUrl.length === 0)(
  "Better Auth native SQL joins on live PostgreSQL 18",
  () => {
    it.live(
      "executes session and account-owner lookups via single LEFT JOIN queries with full field parity",
      () =>
        Effect.gen(function* () {
          const dbUrl = yield* ownDatabase;
          const { authService, rawSql, recorder, sendAuth } = yield* makeLiveAuthFixture(dbUrl);

          const email = "joins-session@peal.example";
          const signUp = yield* Effect.promise(() =>
            sendAuth("/api/auth/sign-up/email", new Map(), {
              email,
              name: "Joins Session User",
              password: PASSWORD,
            }),
          );
          expect(signUp.response.status).toBe(200);
          const unverifiedCookies = signUp.cookies;

          // Verify baseline session state (secondFactorVerified: false, twoFactorEnabled: false, emailVerified: false)
          const headersBefore2fa = new globalThis.Headers({
            cookie: toCookieHeader(unverifiedCookies),
          });
          const before2faSession = yield* authService.getSession(headersBefore2fa);
          expect(before2faSession).not.toBeNull();
          expect(before2faSession?.email).toBe(email);
          expect(before2faSession?.emailVerified).toBe(false);
          expect(before2faSession?.twoFactorEnabled).toBe(false);
          expect(before2faSession?.secondFactorVerified).toBe(false);
          const sessionTokenBefore2fa = before2faSession?.sessionToken ?? "";
          const userId = before2faSession?.userId ?? "";
          expect(sessionTokenBefore2fa.length).toBeGreaterThan(0);

          const ctx = yield* Effect.promise(() => authService.auth.$context);

          // 1. internalAdapter.findSession
          recorder.reset();
          const internalBefore2fa = yield* Effect.promise(() =>
            ctx.internalAdapter.findSession(sessionTokenBefore2fa),
          );
          const internalFindSessionQueries = [...recorder.queries];
          const internalFindSessionReserves = recorder.reserveCount;

          expect(internalBefore2fa).not.toBeNull();
          expect(internalBefore2fa?.user.email).toBe(email);
          expect(internalBefore2fa?.user.emailVerified).toBe(false);
          expect(internalBefore2fa?.session.expiresAt).toBeInstanceOf(Date);
          expect(internalBefore2fa?.session.createdAt).toBeInstanceOf(Date);
          expect(internalBefore2fa?.session.updatedAt).toBeInstanceOf(Date);
          expect(internalBefore2fa?.user.createdAt).toBeInstanceOf(Date);
          expect(internalBefore2fa?.user.updatedAt).toBeInstanceOf(Date);
          expect(Number.isFinite(internalBefore2fa?.session.expiresAt.getTime())).toBe(true);

          // 2. auth.api.getSession
          recorder.reset();
          const apiSessionBefore2fa = yield* Effect.promise(() =>
            authService.auth.api.getSession({ headers: headersBefore2fa }),
          );
          const apiGetSessionQueries = [...recorder.queries];
          const apiGetSessionReserves = recorder.reserveCount;

          expect(apiSessionBefore2fa).not.toBeNull();
          expect(apiSessionBefore2fa?.session.secondFactorVerified).toBe(false);
          expect(apiSessionBefore2fa?.user.twoFactorEnabled).toBe(false);
          expect(apiSessionBefore2fa?.user.emailVerified).toBe(false);
          expect(apiSessionBefore2fa?.session.expiresAt).toBeInstanceOf(Date);
          expect(apiSessionBefore2fa?.session.createdAt).toBeInstanceOf(Date);
          expect(apiSessionBefore2fa?.session.updatedAt).toBeInstanceOf(Date);
          expect(apiSessionBefore2fa?.user.createdAt).toBeInstanceOf(Date);
          expect(apiSessionBefore2fa?.user.updatedAt).toBeInstanceOf(Date);

          // 3. PealBetterAuthLive.getSession (1 joined session+user + 1 account lookup)
          recorder.reset();
          const pealSessionBefore2fa = yield* authService.getSession(headersBefore2fa);
          const pealGetSessionQueries = [...recorder.queries];
          const pealGetSessionReserves = recorder.reserveCount;

          expect(pealSessionBefore2fa).not.toBeNull();
          expect(pealSessionBefore2fa?.secondFactorVerified).toBe(false);

          // 4. internalAdapter.findSessions
          recorder.reset();
          const sessionsList = yield* Effect.promise(() =>
            ctx.internalAdapter.findSessions([sessionTokenBefore2fa]),
          );
          const findSessionsQueries = [...recorder.queries];
          const findSessionsReserves = recorder.reserveCount;
          expect(sessionsList).toHaveLength(1);
          expect(sessionsList[0]?.user.email).toBe(email);

          // 5. internalAdapter.findAccountOwnerByKey
          recorder.reset();
          const accountOwner = yield* Effect.promise(() =>
            ctx.internalAdapter.findAccountOwnerByKey({
              accountId: userId,
              providerId: "credential",
            }),
          );
          const findAccountOwnerQueries = [...recorder.queries];
          const findAccountOwnerReserves = recorder.reserveCount;
          expect(accountOwner?.kind).toBe("owned");
          expect(accountOwner?.kind === "owned" ? accountOwner.user.email : null).toBe(email);

          expect({
            apiGetSessionQueries: apiGetSessionQueries.length,
            apiGetSessionReserves,
            findAccountOwnerQueries: findAccountOwnerQueries.length,
            findAccountOwnerReserves,
            findSessionsQueries: findSessionsQueries.length,
            findSessionsReserves,
            internalFindSessionQueries: internalFindSessionQueries.length,
            internalFindSessionReserves,
            pealGetSessionQueries: pealGetSessionQueries.length,
            pealGetSessionReserves,
          }).toEqual({
            apiGetSessionQueries: 1,
            apiGetSessionReserves: 1,
            findAccountOwnerQueries: 1,
            findAccountOwnerReserves: 1,
            findSessionsQueries: 1,
            findSessionsReserves: 1,
            internalFindSessionQueries: 1,
            internalFindSessionReserves: 1,
            pealGetSessionQueries: 2,
            pealGetSessionReserves: 2,
          });
          expect(internalFindSessionQueries[0]?.toUpperCase()).toContain("LEFT JOIN");
          expect(apiGetSessionQueries[0]?.toUpperCase()).toContain("LEFT JOIN");
          expect(pealGetSessionQueries[0]?.toUpperCase()).toContain("LEFT JOIN");
          expect(findSessionsQueries[0]?.toUpperCase()).toContain("LEFT JOIN");
          expect(findAccountOwnerQueries[0]?.toUpperCase()).toContain("LEFT JOIN");

          // 6. Mark emailVerified = true and enroll + verify TOTP 2FA so secondFactorVerified = true & twoFactorEnabled = true
          yield* rawSql.unsafe(`UPDATE "user" SET "emailVerified" = true WHERE "id" = $1`, [
            userId,
          ]);

          const enable2fa = yield* Effect.promise(() =>
            sendAuth("/api/auth/two-factor/enable", unverifiedCookies, { password: PASSWORD }),
          );
          expect(enable2fa.response.status).toBe(200);
          const enable2faJson = yield* Effect.promise(() => enable2fa.response.json());
          const enrolled = Schema.decodeUnknownSync(EnrolTwoFactorBody)(enable2faJson);

          const verify2fa = yield* Effect.promise(() =>
            sendAuth("/api/auth/two-factor/verify-totp", enable2fa.cookies, {
              code: generateTotpCode(enrolled.totpURI),
            }),
          );
          expect(verify2fa.response.status).toBe(200);

          const headersAfter2fa = new globalThis.Headers({
            cookie: toCookieHeader(verify2fa.cookies),
          });
          recorder.reset();
          const apiSessionAfter2fa = yield* Effect.promise(() =>
            authService.auth.api.getSession({ headers: headersAfter2fa }),
          );
          expect(recorder.queries).toHaveLength(1);
          expect(recorder.reserveCount).toBe(1);
          expect(apiSessionAfter2fa).not.toBeNull();
          expect(apiSessionAfter2fa?.session.secondFactorVerified).toBe(true);
          expect(apiSessionAfter2fa?.user.twoFactorEnabled).toBe(true);
          expect(apiSessionAfter2fa?.user.emailVerified).toBe(true);
          expect(apiSessionAfter2fa?.session.expiresAt).toBeInstanceOf(Date);
          expect(apiSessionAfter2fa?.session.createdAt).toBeInstanceOf(Date);
          expect(apiSessionAfter2fa?.session.updatedAt).toBeInstanceOf(Date);
          expect(apiSessionAfter2fa?.user.createdAt).toBeInstanceOf(Date);
          expect(apiSessionAfter2fa?.user.updatedAt).toBeInstanceOf(Date);

          const pealSessionAfter2fa = yield* authService.getSession(headersAfter2fa);
          expect(pealSessionAfter2fa).not.toBeNull();
          expect(pealSessionAfter2fa?.secondFactorVerified).toBe(true);
          expect(pealSessionAfter2fa?.twoFactorEnabled).toBe(true);
          expect(pealSessionAfter2fa?.emailVerified).toBe(true);
        }).pipe(Effect.scoped),
      30_000,
    );

    it.live(
      "returns 0, 1, and multiple accounts via findUserByEmail({ includeAccounts: true }) in a single LEFT JOIN query",
      () =>
        Effect.gen(function* () {
          const dbUrl = yield* ownDatabase;
          const { authService, recorder, sendAuth } = yield* makeLiveAuthFixture(dbUrl);
          const ctx = yield* Effect.promise(() => authService.auth.$context);

          // Case A: User with 0 accounts must return [] (not [null]) in 1 SQL query
          const zeroEmail = "zero-accounts@peal.example";
          const now = new Date();
          yield* Effect.promise(() =>
            ctx.adapter.create({
              data: {
                createdAt: now,
                email: zeroEmail,
                emailVerified: true,
                name: "Zero Accounts User",
                updatedAt: now,
              },
              model: "user",
            }),
          );

          recorder.reset();
          const zeroResult = yield* Effect.promise(() =>
            ctx.internalAdapter.findUserByEmail(zeroEmail, { includeAccounts: true }),
          );
          const zeroQueries = [...recorder.queries];
          const zeroReserves = recorder.reserveCount;
          expect(zeroResult).not.toBeNull();
          expect(zeroResult?.user.email).toBe(zeroEmail);
          expect(zeroResult?.accounts).toEqual([]);

          // Case B: User with 1 credential account preserves password hash in 1 SQL query
          const credEmail = "credential-account@peal.example";
          const signUp = yield* Effect.promise(() =>
            sendAuth("/api/auth/sign-up/email", new Map(), {
              email: credEmail,
              name: "Credential User",
              password: PASSWORD,
            }),
          );
          expect(signUp.response.status).toBe(200);

          recorder.reset();
          const oneResult = yield* Effect.promise(() =>
            ctx.internalAdapter.findUserByEmail(credEmail, { includeAccounts: true }),
          );
          const oneQueries = [...recorder.queries];
          const oneReserves = recorder.reserveCount;
          expect(oneResult).not.toBeNull();
          expect(oneResult?.accounts).toHaveLength(1);
          expect(oneResult?.accounts[0]?.providerId).toBe("credential");
          expect(
            Schema.decodeUnknownSync(Schema.NonEmptyString)(oneResult?.accounts[0]?.password)
              .length,
          ).toBeGreaterThan(0);

          // Case C: User with 3 accounts (credential + google + github) returns all 3 in 1 SQL query
          const userId = oneResult?.user.id ?? "";
          yield* Effect.promise(() =>
            ctx.internalAdapter.linkAccount({
              accountId: "google-sub-synthetic-1",
              providerId: "google",
              userId,
            }),
          );
          yield* Effect.promise(() =>
            ctx.internalAdapter.linkAccount({
              accountId: "github-sub-synthetic-2",
              providerId: "github",
              userId,
            }),
          );

          recorder.reset();
          const multiResult = yield* Effect.promise(() =>
            ctx.internalAdapter.findUserByEmail(credEmail, { includeAccounts: true }),
          );
          const multiQueries = [...recorder.queries];
          const multiReserves = recorder.reserveCount;
          expect(multiResult).not.toBeNull();
          expect(multiResult?.accounts).toHaveLength(3);
          const providers = multiResult?.accounts.map((acct) => acct.providerId).toSorted();
          expect(providers).toEqual(["credential", "github", "google"]);
          const credentialAccount = multiResult?.accounts.find(
            (acct) => acct.providerId === "credential",
          );
          expect((credentialAccount?.password ?? "").length).toBeGreaterThan(0);

          expect({
            multiQueries: multiQueries.length,
            multiReserves,
            oneQueries: oneQueries.length,
            oneReserves,
            zeroQueries: zeroQueries.length,
            zeroReserves,
          }).toEqual({
            multiQueries: 1,
            multiReserves: 1,
            oneQueries: 1,
            oneReserves: 1,
            zeroQueries: 1,
            zeroReserves: 1,
          });
          expect(zeroQueries[0]?.toUpperCase()).toContain("LEFT JOIN");
          expect(oneQueries[0]?.toUpperCase()).toContain("LEFT JOIN");
          expect(multiQueries[0]?.toUpperCase()).toContain("LEFT JOIN");
        }).pipe(Effect.scoped),
      30_000,
    );

    it.live(
      "fails closed (returns null) when a session row is orphaned without a matching user",
      () =>
        Effect.gen(function* () {
          const dbUrl = yield* ownDatabase;
          const { authService, rawSql, recorder, sendAuth } = yield* makeLiveAuthFixture(dbUrl);
          const ctx = yield* Effect.promise(() => authService.auth.$context);

          const signUp = yield* Effect.promise(() =>
            sendAuth("/api/auth/sign-up/email", new Map(), {
              email: "orphan-session@peal.example",
              name: "Orphan User",
              password: PASSWORD,
            }),
          );
          expect(signUp.response.status).toBe(200);

          const cookieHeader = toCookieHeader(signUp.cookies);
          const headers = new globalThis.Headers({ cookie: cookieHeader });
          const sessionBefore = yield* authService.getSession(headers);
          expect(sessionBefore).not.toBeNull();
          const orphanToken = sessionBefore?.sessionToken ?? "";
          const userId = sessionBefore?.userId ?? "";

          // Drop foreign keys on "session" in this isolated test DB so we can leave a genuine orphaned session row
          const fkRows = yield* rawSql.unsafe(
            `SELECT conname FROM pg_constraint WHERE conrelid = '"session"'::regclass AND contype = 'f'`,
          );
          const fks = Schema.decodeUnknownSync(Schema.Array(ConstraintNameRow))(fkRows);
          for (const fk of fks) {
            yield* rawSql.unsafe(`ALTER TABLE "session" DROP CONSTRAINT "${fk.conname}"`);
          }
          yield* rawSql.unsafe(`DELETE FROM "user" WHERE "id" = $1`, [userId]);

          recorder.reset();
          const foundOrphan = yield* Effect.promise(() =>
            ctx.internalAdapter.findSession(orphanToken),
          );
          expect(recorder.queries).toHaveLength(1);
          expect(recorder.queries[0]?.toUpperCase()).toContain("LEFT JOIN");
          expect(foundOrphan).toBeNull();

          const sessionAfter = yield* authService.getSession(headers);
          expect(sessionAfter).toBeNull();
        }).pipe(Effect.scoped),
      30_000,
    );
  },
);

describe("Better Auth native SQL joins schema invariants", () => {
  it.live(
    "keeps all Better Auth Kysely _joined_<table>_<col> aliases within PostgreSQL 63-byte NAMEDATALEN limit",
    () =>
      Effect.gen(function* () {
        const baseInfra = Layer.mergeAll(
          ServerConfigTest({
            apiUrl: API_URL,
            appUrl: APP_URL,
            billingEnabled: false,
          }),
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
        );
        const authContext = yield* Layer.build(PealBetterAuthLive.pipe(Layer.provide(baseInfra)));
        const authService = Context.get(authContext, PealBetterAuth);
        const ctx = yield* Effect.promise(() => authService.auth.$context);

        const joinableTables = ["session", "user", "account"] as const;
        const violations: string[] = [];

        for (const tableKey of joinableTables) {
          const table = ctx.tables[tableKey];
          expect(table).toBeDefined();
          if (table === undefined) {
            continue;
          }
          const modelName = table.modelName ?? tableKey;
          const fieldNames = new Set<string>(["id"]);
          for (const [fieldKey, fieldAttr] of Object.entries(table.fields)) {
            fieldNames.add(fieldAttr.fieldName ?? fieldKey);
          }

          for (const fieldName of fieldNames) {
            const alias = `_joined_${modelName}_${fieldName}`;
            const byteLength = Buffer.byteLength(alias, "utf8");
            if (byteLength > POSTGRES_MAX_IDENTIFIER_BYTES) {
              violations.push(`${alias} (${String(byteLength)} bytes)`);
            }
          }
        }

        expect(violations).toEqual([]);
      }).pipe(Effect.scoped),
  );
});

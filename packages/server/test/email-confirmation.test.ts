import { describe, expect, it } from "@effect/vitest";
import { createEmailVerificationToken } from "better-auth/api";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { TestBrowser } from "./identity-harness.ts";
import { APP_URL, makeIdentityApp, readJson } from "./identity-harness.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const OWN_PASSWORD = "InboxOwner!2026";
const OTHER_PASSWORD = "SomeoneElse!2026";

const AUTH_SECRET = "synthetic-secret-for-confirmation-links-0001";

const Refusal = Schema.Struct({ code: Schema.String, message: Schema.String });

const currentHour = Effect.map(Clock.currentTimeMillis, (nowMs) => Math.floor(nowMs / 3_600_000));

const confirmationApp = (postgres: string | undefined) =>
  Effect.gen(function* () {
    // Like production: a password only works once the address is confirmed.
    const app = yield* makeIdentityApp({
      config: { authSecret: Redacted.make(AUTH_SECRET), nodeEnv: "production" },
      ...(postgres !== undefined ? { postgresUrl: postgres } : {}),
    });
    const email = `inbox-${crypto.randomUUID().slice(0, 8)}@elsewhere.example`;
    const signUp = async (browser: TestBrowser, password: string) => {
      const response = await browser.send("/api/auth/sign-up/email", {
        body: { email, name: "Synthetic Person", password },
      });
      expect(response.status).toBe(200);
      expect((await browser.session()).authenticated).toBe(false);
    };
    const signIn = async (browser: TestBrowser, password: string) =>
      await browser.send("/api/auth/sign-in/email", { body: { email, password } });
    const openMail = (browser: TestBrowser) => app.openVerificationMail(email, browser);
    const mailCount = async () => (await app.sentMail()).filter((mail) => mail.to === email).length;

    return { app, email, mailCount, openMail, signIn, signUp };
  });

const suite = (postgres: string | undefined) => {
  it.live("signs the person in when the link opens in the browser that signed up", () =>
    Effect.gen(function* () {
      const { app, email, openMail, signIn, signUp } = yield* confirmationApp(postgres);
      yield* Effect.promise(async () => {
        const browser = app.newBrowser();
        await signUp(browser, OWN_PASSWORD);
        await openMail(browser);
        expect((await browser.session()).user).toMatchObject({ email, emailVerified: true });
        expect((await signIn(app.newBrowser(), OWN_PASSWORD)).status).toBe(200);
      });
    }).pipe(Effect.scoped),
  );

  it.live("brings people back to the app when a sign-in at Google or GitHub expired", () =>
    Effect.gen(function* () {
      const { app } = yield* confirmationApp(postgres);
      yield* Effect.promise(async () => {
        const response = await app
          .newBrowser()
          .send("/api/auth/callback/google?code=synthetic&state=expired");
        expect(response.status).toBe(302);
        expect(response.headers.get("location")).toBe(`${APP_URL}/login?error=state_mismatch`);
      });
    }).pipe(Effect.scoped),
  );

  it.live("asks for the password when the link opens in another browser", () =>
    Effect.gen(function* () {
      const { app, openMail, signIn, signUp } = yield* confirmationApp(postgres);
      yield* Effect.promise(async () => {
        await signUp(app.newBrowser(), OWN_PASSWORD);
        const phone = app.newBrowser();
        const opened = await openMail(phone);
        expect(opened.headers.get("location")).toBe(`${APP_URL}/login?confirm=email`);
        expect((await phone.session()).authenticated).toBe(false);
        // Opening the link confirms nothing for any other browser.
        expect((await signIn(app.newBrowser(), OWN_PASSWORD)).status).toBe(403);
        expect((await signIn(phone, OTHER_PASSWORD)).status).toBe(401);
        expect((await phone.session()).authenticated).toBe(false);

        expect((await signIn(phone, OWN_PASSWORD)).status).toBe(200);
        expect((await phone.session()).user?.emailVerified).toBe(true);
        expect((await signIn(app.newBrowser(), OWN_PASSWORD)).status).toBe(200);
      });
    }).pipe(Effect.scoped),
  );

  it.live("never lets in a password set by someone who cannot read the inbox", () =>
    Effect.gen(function* () {
      const { app, openMail, signIn, signUp } = yield* confirmationApp(postgres);
      yield* Effect.promise(async () => {
        const stranger = app.newBrowser();
        await signUp(stranger, OTHER_PASSWORD);
        const inbox = app.newBrowser();
        await openMail(inbox);
        expect((await signIn(stranger, OTHER_PASSWORD)).status).toBe(403);

        // The owner of the inbox signs up with their own password, which replaces the other one.
        await signUp(inbox, OWN_PASSWORD);
        // Signing up again elsewhere changes nothing about the link they are about to open.
        await signUp(stranger, OTHER_PASSWORD);
        await openMail(inbox);
        expect((await inbox.session()).user?.emailVerified).toBe(true);
        expect((await signIn(stranger, OTHER_PASSWORD)).status).toBe(401);
        expect((await stranger.session()).authenticated).toBe(false);
        expect((await signIn(app.newBrowser(), OWN_PASSWORD)).status).toBe(200);

        // A sign-up for a confirmed address keeps its password, whatever the browser remembers.
        await signUp(stranger, OTHER_PASSWORD);
        await openMail(stranger);
        expect((await stranger.session()).authenticated).toBe(false);
        expect((await signIn(app.newBrowser(), OTHER_PASSWORD)).status).toBe(401);
      });
    }).pipe(Effect.scoped),
  );

  // What the restore runbook does to a password that changed since the backup.
  it.live("lets someone whose password was cleared choose a new one by signing up again", () =>
    Effect.gen(function* () {
      const { app, openMail, signIn, signUp } = yield* confirmationApp(postgres);
      yield* Effect.promise(async () => {
        const browser = app.newBrowser();
        await signUp(browser, OTHER_PASSWORD);
        await openMail(browser);
        const userId = (await browser.session()).user?.id ?? "";
        const ownedByUser = { field: "userId", value: userId };
        await app.adapter.update({
          model: "account",
          update: { password: null },
          where: [ownedByUser, { field: "providerId", value: "credential" }],
        });
        await app.adapter.update({
          model: "user",
          update: { emailVerified: false },
          where: [{ field: "id", value: userId }],
        });
        await app.adapter.deleteMany({ model: "session", where: [ownedByUser] });
        expect((await signIn(app.newBrowser(), OTHER_PASSWORD)).status).toBe(401);

        const again = app.newBrowser();
        await signUp(again, OWN_PASSWORD);
        await openMail(again);
        expect((await again.session()).user).toMatchObject({ emailVerified: true, id: userId });
        expect((await signIn(app.newBrowser(), OWN_PASSWORD)).status).toBe(200);
        expect((await signIn(app.newBrowser(), OTHER_PASSWORD)).status).toBe(401);
      });
    }).pipe(Effect.scoped),
  );

  it.live("sends a new link when a sign-in is refused, and only for the right password", () =>
    Effect.gen(function* () {
      const { app, mailCount, openMail, signIn, signUp } = yield* confirmationApp(postgres);
      yield* Effect.promise(async () => {
        await signUp(app.newBrowser(), OWN_PASSWORD);
        expect(await mailCount()).toBe(1);
        const later = app.newBrowser();
        expect((await signIn(later, OTHER_PASSWORD)).status).toBe(401);
        expect(await mailCount()).toBe(1);

        const refused = await signIn(later, OWN_PASSWORD);
        expect(refused.status).toBe(403);
        expect(await readJson(refused, Refusal)).toEqual({
          code: "EMAIL_NOT_VERIFIED",
          message:
            "Confirm your email address first, with the newest link we mailed you. After an hour, sign in again for a new one.",
        });
        expect(await mailCount()).toBe(2);
        const opened = await openMail(later);
        // The API runs on another host and has no page to show.
        expect(opened.headers.get("location")).toBe(`${APP_URL}/`);
        expect((await later.session()).user?.emailVerified).toBe(true);
      });
    }).pipe(Effect.scoped),
  );

  it.live("leaves a working link in the inbox when someone else used up its mail", () =>
    Effect.gen(function* () {
      const { app, email, mailCount, openMail, signIn, signUp } = yield* confirmationApp(postgres);
      const startHour = yield* currentHour;

      /** The day's mail is spent, and only a new hour may have added to it. */
      const expectNoMoreMail = Effect.gen(function* () {
        const sent = yield* Effect.promise(mailCount);
        const hour = yield* currentHour;
        expect(sent).toBeGreaterThanOrEqual(10);
        expect(sent).toBeLessThanOrEqual(10 + hour - startHour);
      });

      const stranger = app.newBrowser();
      const inbox = app.newBrowser();
      yield* Effect.promise(() => signUp(stranger, OTHER_PASSWORD));
      yield* Effect.forEach(
        Array.from({ length: 12 }),
        () =>
          Effect.promise(() =>
            stranger.send("/api/auth/send-verification-email", { body: { email } }),
          ),
        { concurrency: 4 },
      );
      yield* expectNoMoreMail;
      yield* Effect.promise(() => signUp(inbox, OWN_PASSWORD));
      yield* expectNoMoreMail;
      yield* Effect.promise(async () => {
        await openMail(inbox);
        expect((await inbox.session()).user).toMatchObject({ email, emailVerified: true });
        expect((await signIn(app.newBrowser(), OWN_PASSWORD)).status).toBe(200);
        expect((await signIn(stranger, OTHER_PASSWORD)).status).toBe(401);
      });
    }).pipe(Effect.scoped),
  );

  it.live("leads back to the app when a link has expired, however it was asked for", () =>
    Effect.gen(function* () {
      const { app, email, signIn, signUp } = yield* confirmationApp(postgres);
      yield* Effect.promise(async () => {
        const browser = app.newBrowser();
        const expired = await createEmailVerificationToken(AUTH_SECRET, email, undefined, -60);
        const openExpired = async () => {
          const sent = (await app.sentMail()).findLast((mail) => mail.to === email);
          const link = new URL(sent?.email.kind === "verifyEmail" ? sent.email.verifyUrl : "");
          link.searchParams.set("token", expired);
          const opened = await browser.send(`${link.pathname}${link.search}`);

          return opened.headers.get("location");
        };
        await signUp(browser, OWN_PASSWORD);
        expect((await signIn(browser, OWN_PASSWORD)).status).toBe(403);
        expect(await openExpired()).toBe(`${APP_URL}/?error=TOKEN_EXPIRED`);

        const askForLink = async (body: Readonly<Record<string, string>>) => {
          const response = await browser.send("/api/auth/send-verification-email", {
            body: { email, ...body },
          });
          expect(response.status).toBe(200);
        };
        await askForLink({});
        expect(await openExpired()).toBe(`${APP_URL}/?error=TOKEN_EXPIRED`);
        await askForLink({ callbackURL: "/onboarding/welcome" });
        expect(await openExpired()).toBe(`${APP_URL}/onboarding/welcome?error=TOKEN_EXPIRED`);
        await askForLink({ callbackURL: `${APP_URL}/signup` });
        expect(await openExpired()).toBe(`${APP_URL}/signup?error=TOKEN_EXPIRED`);
      });
    }).pipe(Effect.scoped),
  );

  it.live("confirms with the password in a browser signed in to another account", () =>
    Effect.gen(function* () {
      const { app, email, openMail, signIn, signUp } = yield* confirmationApp(postgres);
      yield* Effect.promise(async () => {
        const other = await app.signUp(
          `other-${crypto.randomUUID().slice(0, 8)}@elsewhere.example`,
        );
        await signUp(app.newBrowser(), OWN_PASSWORD);

        const opened = await openMail(other.browser);
        expect(opened.headers.get("location")).toBe(`${APP_URL}/login?confirm=email`);
        expect((await other.browser.session()).user?.email).toBe(other.email);

        expect((await signIn(other.browser, OWN_PASSWORD)).status).toBe(200);
        expect((await other.browser.session()).user).toMatchObject({ email, emailVerified: true });
      });
    }).pipe(Effect.scoped),
  );
};

describe("Confirming an address", () => {
  suite(undefined);
});

describe.skipIf(!postgresUrl)("Confirming an address on PostgreSQL", () => {
  suite(postgresUrl);
});

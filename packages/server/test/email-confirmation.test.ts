import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { TestBrowser } from "./identity-harness.ts";
import { APP_URL, makeIdentityApp, readJson } from "./identity-harness.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const OWN_PASSWORD = "InboxOwner!2026";
const OTHER_PASSWORD = "SomeoneElse!2026";

const Refusal = Schema.Struct({ code: Schema.String, message: Schema.String });

const confirmationApp = (postgres: string | undefined) =>
  Effect.gen(function* () {
    // Like production: a password only works once the address is confirmed.
    const app = yield* makeIdentityApp({
      config: { nodeEnv: "production" },
      ...(postgres !== undefined ? { postgresUrl: postgres } : {}),
    });
    const email = `inbox-${crypto.randomUUID().slice(0, 8)}@elsewhere.example`;
    const signUp = async (browser: TestBrowser, password: string) => {
      const res = await browser.send("/api/auth/sign-up/email", {
        body: { email, name: "Synthetic Person", password },
      });
      expect(res.status).toBe(200);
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
          message: "Confirm your email address first. We've sent you a new link.",
        });
        expect(await mailCount()).toBe(2);
        await openMail(later);
        expect((await later.session()).user?.emailVerified).toBe(true);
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

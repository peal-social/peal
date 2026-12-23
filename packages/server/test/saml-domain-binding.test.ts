import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../src/config/ServerConfig.ts";
import { makeIdentityApp, makeIdentityProvider, PASSWORD, readJson } from "./identity-harness.ts";

const DOMAIN = "directory.example";
const IdRow = Schema.Struct({ id: Schema.String });

const samlWorkspaceWith = (config: Partial<ServerConfigValues>) =>
  Effect.gen(function* () {
    const app = yield* makeIdentityApp({ config });
    const idp = makeIdentityProvider("idp.directory.example");

    return yield* Effect.promise(async () => {
      const owner = await app.signUpOwner(`owner@${DOMAIN}`, "saml-binding");
      const saved = await app.putSaml(owner.browser, owner.workspaceId, {
        ...idp.samlSettings,
        domain: DOMAIN,
        enabled: true,
      });
      await app.publishTxtAndVerify(
        owner.browser,
        owner.workspaceId,
        DOMAIN,
        saved.verificationToken,
      );
      const findUser = async (email: string) => {
        const row = await app.adapter.findOne<object>({
          model: "user",
          where: [{ field: "email", value: email }],
        });

        return row === null ? null : Schema.decodeUnknownSync(IdRow)(row);
      };

      return { app, findUser, idp, owner };
    });
  });

const samlWorkspace = samlWorkspaceWith({});

type SamlWorkspace = Effect.Success<typeof samlWorkspace>;

const expectRefused = async (
  { app, idp, owner }: SamlWorkspace,
  subject: { readonly email: string; readonly nameId: string },
) => {
  const browser = app.newBrowser();
  const res = await idp.signIn(browser, owner.workspaceId, subject);
  expect(res.headers.get("location")).toContain("error=email_outside_saml_domain");
  expect((await browser.session()).authenticated).toBe(false);
};

describe("SAML sign-in stays inside the verified domain", () => {
  it.live("signs in people on the domain and creates no account for any other address", () =>
    Effect.gen(function* () {
      const workspace = yield* samlWorkspace;
      const { app, findUser, idp, owner } = workspace;
      yield* Effect.promise(async () => {
        const employee = app.newBrowser();
        const res = await idp.signIn(employee, owner.workspaceId, {
          email: `Employee@${DOMAIN.toUpperCase()}`,
          nameId: "employee-1",
        });
        expect(res.headers.get("location")).not.toContain("error=");
        expect((await employee.session()).user?.email).toBe(`employee@${DOMAIN}`);

        const outsiders = [
          "stranger@elsewhere.example",
          `stranger@team.${DOMAIN}`,
          `stranger@not${DOMAIN}`,
          `stranger@${DOMAIN}.elsewhere.example`,
          `stranger@elsewhere.example,x@${DOMAIN}`,
          `stranger@elsewhere.example@${DOMAIN}`,
        ];
        for (const [index, email] of outsiders.entries()) {
          await expectRefused(workspace, { email, nameId: `outsider-${String(index)}` });
          expect(await findUser(email)).toBeNull();
        }
        const mails = await app.sentMail();
        expect(mails.some((mail) => mail.to.includes("elsewhere.example"))).toBe(false);
      });
    }).pipe(Effect.scoped),
  );

  it.live("checks the address again when the person already has a linked account", () =>
    Effect.gen(function* () {
      const workspace = yield* samlWorkspace;
      const { app, idp, owner } = workspace;
      yield* Effect.promise(async () => {
        const inside = { email: `inside@${DOMAIN}`, nameId: "inside-1" };
        await idp.signIn(app.newBrowser(), owner.workspaceId, inside);
        await expectRefused(workspace, { ...inside, email: "inside@elsewhere.example" });

        // A link to an account whose own address is on another domain is refused as well,
        // whatever address the identity provider asserts.
        const outsider = await app.signUp("outsider@elsewhere.example");
        await app.adapter.create({
          data: {
            accountId: "outsider-1",
            createdAt: new Date(),
            providerId: `peal_${owner.workspaceId}`,
            updatedAt: new Date(),
            userId: outsider.userId,
          },
          model: "account",
        });
        await expectRefused(workspace, { email: `alias@${DOMAIN}`, nameId: "outsider-1" });
      });
    }).pipe(Effect.scoped),
  );

  it.live("does not let a published DNS record vouch for settings saved after it", () =>
    Effect.gen(function* () {
      const app = yield* makeIdentityApp();
      yield* Effect.promise(async () => {
        const { browser, workspaceId } = await app.signUpOwner(`owner@${DOMAIN}`, "saml-pending");
        const save = async (host: string) =>
          await app.putSaml(browser, workspaceId, {
            ...makeIdentityProvider(host).samlSettings,
            domain: DOMAIN,
            enabled: true,
          });
        const agreed = await save("idp.directory.example");
        app.dnsTxt.set(`_peal-sso-verify.${DOMAIN}`, [[agreed.verificationToken]]);
        await save("rogue-idp.example");
        expect(await app.checkDomain(browser, workspaceId)).toBe(false);
      });
    }).pipe(Effect.scoped),
  );

  it.live("asks for a new DNS record when the identity provider changes", () =>
    Effect.gen(function* () {
      const { app, idp, owner } = yield* samlWorkspace;
      yield* Effect.promise(async () => {
        const rogue = makeIdentityProvider("rogue-idp.example");
        const { browser, workspaceId } = owner;
        const changes = [
          { certificate: rogue.samlSettings.certificate },
          { issuer: rogue.samlSettings.issuer },
          { entryPoint: rogue.samlSettings.entryPoint },
        ];
        for (const change of changes) {
          const before = await app.putSaml(browser, workspaceId, { enabled: true });
          expect(before.domainVerified).toBe(true);

          const changed = await app.putSaml(browser, workspaceId, { ...change, enabled: true });
          expect(changed.domainVerified).toBe(false);
          expect(changed.verificationToken).not.toBe(before.verificationToken);
          // The TXT record published for the previous settings proves nothing about these ones.
          expect(await app.checkDomain(browser, workspaceId)).toBe(false);

          const attempt = await app.newBrowser().send("/api/auth/sign-in/sso", {
            body: { callbackURL: "/", providerId: `peal_${workspaceId}` },
          });
          expect(attempt.status).toBe(401);

          await app.publishTxtAndVerify(browser, workspaceId, DOMAIN, changed.verificationToken);
        }

        const employee = app.newBrowser();
        await rogue.signIn(employee, workspaceId, {
          email: `employee@${DOMAIN}`,
          nameId: "employee-1",
        });
        expect((await employee.session()).authenticated).toBe(true);
        // The previous identity provider no longer signs anyone in.
        const stale = app.newBrowser();
        await idp.signIn(stale, workspaceId, {
          email: `employee@${DOMAIN}`,
          nameId: "employee-1",
        });
        expect((await stale.session()).authenticated).toBe(false);
      });
    }).pipe(Effect.scoped),
  );
});

const GithubStart = Schema.Struct({ url: Schema.String });

describe("Confirming an email address", () => {
  it.live("opens no session for a GitHub account whose address GitHub has not confirmed", () =>
    Effect.gen(function* () {
      const app = yield* makeIdentityApp({
        config: {
          githubClientId: Option.some("github_client"),
          githubClientSecret: Option.some(Redacted.make("synthetic")),
          nodeEnv: "production",
        },
      });
      let verified = false;
      const email = "octo@elsewhere.example";
      const realFetch = globalThis.fetch;
      const fakeGithub = async (target: Parameters<typeof fetch>[0]) => {
        const url = new URL(target instanceof Request ? target.url : String(target));
        if (url.pathname === "/login/oauth/access_token") {
          return Response.json({
            access_token: "synthetic",
            scope: "user:email",
            token_type: "bearer",
          });
        }

        return url.pathname === "/user/emails"
          ? Response.json([{ email, primary: true, verified, visibility: null }])
          : Response.json({ email: null, id: 4242, login: "octo", name: "Octo" });
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          globalThis.fetch = Object.assign(fakeGithub, realFetch);
        }),
        () =>
          Effect.sync(() => {
            globalThis.fetch = realFetch;
          }),
      );

      yield* Effect.promise(async () => {
        const signIn = async () => {
          const browser = app.newBrowser();
          const started = await browser.send("/api/auth/sign-in/social", {
            body: { callbackURL: "https://app.peal.example/", provider: "github" },
          });
          const state = new URL((await readJson(started, GithubStart)).url).searchParams.get(
            "state",
          );
          await browser.send(`/api/auth/callback/github?code=synthetic&state=${state ?? ""}`);

          return (await browser.session()).authenticated;
        };

        const mailCount = async () => (await app.sentMail()).length;
        expect(await signIn()).toBe(false);
        expect(await mailCount()).toBe(1);
        // Links expire, so each refused sign-in sends a new one.
        expect(await signIn()).toBe(false);
        expect(await mailCount()).toBe(2);
        const inbox = app.newBrowser();
        await app.openVerificationMail(email, inbox);
        expect((await inbox.session()).user?.email).toBe(email);
        verified = true;
        expect(await signIn()).toBe(true);
      });
    }).pipe(Effect.scoped),
  );

  it.live("drops the sessions, linked identities and grants added before it was confirmed", () =>
    Effect.gen(function* () {
      const { app, idp, owner } = yield* samlWorkspace;
      yield* Effect.promise(async () => {
        const email = `newcomer@${DOMAIN}`;
        const subject = { email, nameId: "newcomer-1" };
        const early = app.newBrowser();
        await idp.signIn(early, owner.workspaceId, subject);
        const userId = (await early.session()).user?.id ?? "";
        const ownedBy = [{ field: "userId", value: userId }];
        await app.adapter.create({
          data: {
            clientId: "client_early",
            createdAt: new Date(),
            scopes: ["workspace:read"],
            updatedAt: new Date(),
            userId,
          },
          model: "oauthConsent",
        });
        expect(await app.adapter.count({ model: "account", where: ownedBy })).toBe(1);

        const inbox = app.newBrowser();
        await app.openVerificationMail(email, inbox);

        const confirmed = await inbox.session();
        expect(confirmed.user).toMatchObject({ emailVerified: true, id: userId });
        expect((await early.session()).authenticated).toBe(false);
        expect(await app.adapter.count({ model: "account", where: ownedBy })).toBe(0);
        expect(await app.adapter.count({ model: "oauthConsent", where: ownedBy })).toBe(0);

        // Now that the address is confirmed, SAML links to it again.
        const again = app.newBrowser();
        await idp.signIn(again, owner.workspaceId, subject);
        expect((await again.session()).user?.id).toBe(userId);
      });
    }).pipe(Effect.scoped),
  );

  it.live("drops the same access when it is confirmed with the password in another browser", () =>
    Effect.gen(function* () {
      const { app, idp, owner } = yield* samlWorkspaceWith({ nodeEnv: "production" });
      yield* Effect.promise(async () => {
        const email = `laptop@${DOMAIN}`;
        const early = app.newBrowser();
        await idp.signIn(early, owner.workspaceId, { email, nameId: "laptop-1" });
        const userId = (await early.session()).user?.id ?? "";
        const ownedBy = [{ field: "userId", value: userId }];
        await app.adapter.create({
          data: {
            clientId: "client_early",
            createdAt: new Date(),
            scopes: ["workspace:read"],
            updatedAt: new Date(),
            userId,
          },
          model: "oauthConsent",
        });

        await app.newBrowser().send("/api/auth/sign-up/email", {
          body: { email, name: "Synthetic Person", password: PASSWORD },
        });
        const phone = app.newBrowser();
        const opened = await app.openVerificationMail(email, phone);
        expect(opened.headers.get("location")).toContain("/login?confirm=email");
        expect((await early.session()).authenticated).toBe(true);

        const signedIn = await phone.send("/api/auth/sign-in/email", {
          body: { email, password: PASSWORD },
        });
        expect(signedIn.status).toBe(200);
        expect((await phone.session()).user).toMatchObject({ emailVerified: true, id: userId });
        expect((await early.session()).authenticated).toBe(false);
        const accounts = await app.adapter.findMany<{ readonly providerId: string }>({
          model: "account",
          where: ownedBy,
        });
        expect(accounts.map((account) => account.providerId)).toEqual(["credential"]);
        expect(await app.adapter.count({ model: "oauthConsent", where: ownedBy })).toBe(0);
      });
    }).pipe(Effect.scoped),
  );

  it.live("keeps the password, so the person can still sign in with it", () =>
    Effect.gen(function* () {
      const app = yield* makeIdentityApp();
      yield* Effect.promise(async () => {
        const { browser, email } = await app.signUp("password@elsewhere.example");
        await app.openVerificationMail(email, browser);
        expect((await browser.session()).user?.emailVerified).toBe(true);

        const other = app.newBrowser();
        const res = await other.send("/api/auth/sign-in/email", {
          body: { email, password: "SyntheticPassword!2026" },
        });
        expect(res.status).toBe(200);
      });
    }).pipe(Effect.scoped),
  );
});

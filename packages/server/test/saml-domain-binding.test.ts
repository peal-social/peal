import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { ServerConfigValues } from "../src/config/ServerConfig.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import {
  APP_URL,
  makeIdentityApp,
  makeIdentityProvider,
  PASSWORD,
  readJson,
} from "./identity-harness.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const DOMAIN = "directory.example";
const RedirectStart = Schema.Struct({ url: Schema.String });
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
      await app.publishTxtAndVerify(owner.browser, {
        domain: DOMAIN,
        token: saved.verificationToken,
        workspaceId: owner.workspaceId,
      });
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
  const response = await idp.signIn(browser, owner.workspaceId, subject);
  expect(response.headers.get("location")).toContain("error=email_outside_saml_domain");
  expect((await browser.session()).authenticated).toBe(false);
};

describe("SAML sign-in stays inside the verified domain", () => {
  it.live(
    "signs in people on the domain and creates no account for any other address",
    () =>
      Effect.gen(function* () {
        const workspace = yield* samlWorkspace;
        const { app, findUser, idp, owner } = workspace;
        yield* Effect.promise(async () => {
          const employee = app.newBrowser();
          const response = await idp.signIn(employee, owner.workspaceId, {
            email: `Employee@${DOMAIN.toUpperCase()}`,
            nameId: "employee-1",
          });
          expect(response.headers.get("location")).not.toContain("error=");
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
    20_000,
  );

  it.live(
    "checks the address again when the person already has a linked account",
    () =>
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
    20_000,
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
          expect(attempt.status).toBe(404);

          await app.publishTxtAndVerify(browser, {
            domain: DOMAIN,
            token: changed.verificationToken,
            workspaceId,
          });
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

/** What the sign-in page does: it only knows the domain someone typed. */
const startByDomain = async (app: SamlWorkspace["app"], domain: string) => {
  const response = await app.newBrowser().send("/api/auth/sign-in/sso", {
    body: { callbackURL: `${APP_URL}/`, domain },
  });

  return response.status === 200
    ? new URL((await readJson(response, RedirectStart)).url).host
    : response.status;
};

const domainClaimSuite = (postgres: string | undefined) => {
  const makeApp = (connections?: number) =>
    makeIdentityApp({
      ...(connections !== undefined ? { connections } : {}),
      ...(postgres !== undefined ? { postgresUrl: postgres } : {}),
    });
  it.live("keeps signing a company in when another workspace claims its domain", () =>
    Effect.gen(function* () {
      const app = yield* makeApp();
      const suffix = crypto.randomUUID().slice(0, 8);
      const domain = `company-${suffix}.example`;
      yield* Effect.promise(async () => {
        const claim = async (slug: string) => {
          const idp = makeIdentityProvider(`idp-${slug}.example`);
          const { browser, workspaceId } = await app.signUpOwner(`${slug}@${domain}`, slug);
          const save = async () =>
            await app.putSaml(browser, workspaceId, {
              ...idp.samlSettings,
              domain,
              enabled: true,
            });

          return { browser, save, token: (await save()).verificationToken, workspaceId };
        };
        const verify = async (owner: Awaited<ReturnType<typeof claim>>) => {
          await app.publishTxtAndVerify(owner.browser, {
            domain,
            token: owner.token,
            workspaceId: owner.workspaceId,
          });
        };

        await claim(`first-${suffix}`);
        expect(await startByDomain(app, domain)).toBe(404);
        const company = await claim(`company-${suffix}`);
        await verify(company);
        expect(await startByDomain(app, domain)).toBe(`idp-company-${suffix}.example`);

        // Saving again rewrites the company's settings, which must not let a later claim in front.
        await claim(`later-${suffix}`);
        await company.save();
        expect(await startByDomain(app, domain)).toBe(`idp-company-${suffix}.example`);
      });
    }).pipe(Effect.scoped),
  );

  it.live(
    "finishes more parallel first sign-ins than there are database connections",
    () =>
      Effect.gen(function* () {
        const connections = 3;
        const app = yield* makeApp(connections);
        const { domain, signIn } = yield* makeCompany(app);
        const people = Array.from({ length: connections * 4 }, (_, index) => ({
          browser: app.newBrowser(),
          email: `person${String(index)}@${domain}`,
        }));
        yield* Effect.forEach(
          people,
          ({ browser, email }) => Effect.promise(() => signIn(browser, email)),
          { concurrency: "unbounded" },
        );
        const mails = yield* Effect.promise(() => app.sentMail());
        for (const { browser, email } of people) {
          const { user } = yield* Effect.promise(() => browser.session());
          expect(user?.email).toBe(email);
          expect(mails.filter((mail) => mail.to === email)).toHaveLength(1);
        }
      }).pipe(Effect.scoped),
    20_000,
  );
};

/** A company that signs in through its own identity provider. */
const makeCompany = (app: SamlWorkspace["app"]) =>
  Effect.promise(async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const domain = `company-${suffix}.example`;
    const idp = makeIdentityProvider(`idp-${suffix}.example`);
    const { browser, workspaceId } = await app.signUpOwner(`owner@${domain}`, `saml-${suffix}`);
    const { verificationToken } = await app.putSaml(browser, workspaceId, {
      ...idp.samlSettings,
      domain,
      enabled: true,
    });
    await app.publishTxtAndVerify(browser, { domain, token: verificationToken, workspaceId });
    const signIn = async (person: ReturnType<typeof app.newBrowser>, email: string) =>
      await idp.signIn(person, workspaceId, { email, nameId: email });

    return { domain, owner: browser, signIn, workspaceId };
  });

describe("SAML claims on one domain", () => {
  domainClaimSuite(undefined);
});

describe.skipIf(!postgresUrl)("SAML claims on one domain, on PostgreSQL", () => {
  domainClaimSuite(postgresUrl);

  it.live("keeps answering while the sign-ins of one company wait for each other", () =>
    Effect.gen(function* () {
      const url = postgresUrl ?? "";
      const connections = 6;
      const app = yield* makeIdentityApp({ connections, postgresUrl: url });
      const { domain, owner, signIn, workspaceId } = yield* makeCompany(app);
      const signIns = yield* Effect.gen(function* () {
        const sql = yield* SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`SELECT id FROM "ssoProvider" WHERE "providerId" = ${`peal_${workspaceId}`} FOR UPDATE`;
            const started = yield* Effect.forEach(
              Array.from({ length: 12 }, (_, index) => `person${String(index)}@${domain}`),
              (email) => Effect.promise(() => signIn(app.newBrowser(), email)),
              { concurrency: "unbounded" },
            ).pipe(Effect.forkScoped({ startImmediately: true }));
            const countWaiting = SqlSchema.findOne({
              Request: Schema.Void,
              Result: Schema.Struct({ count: Schema.Finite }),
              execute: () => sql`
                SELECT count(*)::int AS count FROM pg_locks
                WHERE NOT granted AND pid <> pg_backend_pid()
                  AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
            });
            // Long enough for the sign-ins to take every connection, if nothing holds them back.
            for (let index = 0; index < 75; index += 1) {
              const { count } = yield* countWaiting(undefined);
              if (count >= connections) {
                break;
              }
              yield* Effect.sleep("20 millis");
            }
            const session = yield* Effect.promise(() => owner.session()).pipe(
              Effect.timeoutOption("3 seconds"),
            );
            expect(Option.getOrNull(session)?.authenticated).toBe(true);

            return started;
          }),
        );
      }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(url), 1)));
      const answers = yield* Fiber.join(signIns);
      expect(new Set(answers.map((response) => response.status))).toEqual(new Set([302]));
    }).pipe(Effect.scoped),
  );

  it.live("deletes claims that an earlier version stored without proof", () =>
    Effect.gen(function* () {
      const url = postgresUrl ?? "";
      const app = yield* makeIdentityApp({ postgresUrl: url });
      const suffix = crypto.randomUUID().slice(0, 8);
      const claims = [true, false, null].map((domainVerified) => ({
        domainVerified,
        providerId: `claim-${String(domainVerified)}-${suffix}`,
      }));
      yield* Effect.promise(async () => {
        const { userId } = await app.signUp(`owner-${suffix}@company.example`);
        for (const claim of claims) {
          await app.adapter.create({
            data: { ...claim, domain: `${claim.providerId}.example`, issuer: "", userId },
            model: "ssoProvider",
          });
        }
      });
      yield* makeIdentityApp({ postgresUrl: url });
      const kept = yield* Effect.forEach(
        claims,
        ({ providerId }) =>
          Effect.promise(() =>
            app.adapter.count({
              model: "ssoProvider",
              where: [{ field: "providerId", value: providerId }],
            }),
          ),
        { concurrency: 1 },
      );
      expect(kept).toEqual([1, 0, 0]);
    }).pipe(Effect.scoped),
  );
});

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
          const state = new URL((await readJson(started, RedirectStart)).url).searchParams.get(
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
        const response = await other.send("/api/auth/sign-in/email", {
          body: { email, password: "SyntheticPassword!2026" },
        });
        expect(response.status).toBe(200);
      });
    }).pipe(Effect.scoped),
  );
});

const signatureWith = (references: number, transforms: number) =>
  `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>${`<ds:Reference URI="#a"><ds:Transforms>${'<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>'.repeat(transforms)}</ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>AAAA</ds:DigestValue></ds:Reference>`.repeat(references)}</ds:SignedInfo><ds:SignatureValue>AAAA</ds:SignatureValue></ds:Signature>`;

const responseWith = (assertionContent: string, messageSignature = "", namespaces = "") =>
  `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"${namespaces} ID="r" Version="2.0">${messageSignature}<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="a">${assertionContent}</saml:Assertion></samlp:Response>`;

// Reading a response takes the only thread, so a small one that makes it slow stops every request.
describe("a SAML response that would take long to read", () => {
  const post = async ({ app, owner }: SamlWorkspace, response: string) => {
    const answer = await app
      .newBrowser()
      .send(`/api/auth/sso/saml2/sp/acs/peal_${owner.workspaceId}`, {
        form: { SAMLResponse: Buffer.from(response).toString("base64") },
      });

    return new URL(answer.headers.get("location") ?? "").searchParams.get("error");
  };

  it.live("is refused before its signature is checked", () =>
    Effect.gen(function* () {
      const workspace = yield* samlWorkspace;
      const signature = signatureWith(1, 2);
      yield* Effect.promise(async () => {
        const children = (count: number, prefix = "") =>
          Array.from({ length: count }, (_, index) => `<${prefix}e${String(index % 90)}/>`).join(
            "",
          );
        const slow = {
          // Canonicalization writes the namespace again on each child, with every quote as `&quot;`.
          "a long namespace on many children": responseWith(
            signature + children(190, "a:"),
            "",
            ` xmlns:a='${'"'.repeat(8000)}'`,
          ),
          "a namespace that grows when it is written": responseWith(
            signature,
            "",
            ` xmlns:a='${'"'.repeat(100)}'`,
          ),
          "a document type": `<!DOCTYPE r [<!ENTITY e "x">]>${responseWith(signature)}`,
          "a tag inside a comment": responseWith(`${signature}<!-- <a> -->`),
          "deep nesting": responseWith(
            `${signature}${children(40).replaceAll("/>", ">")}x${children(40).replaceAll("<", "</").replaceAll("/>", ">")}`,
          ),
          "many attributes on one element": responseWith(
            `${signature}<e ${Array.from({ length: 31 }, (_, index) => `a${String(index)}=""`).join(" ")}/>`,
          ),
          "many children of one element": responseWith(signature + children(125)),
          "many elements of different names": responseWith(
            `${signature}<x>${children(100)}</x><y>${children(100)}</y>`,
          ),
          "a repeated element with another prefix": responseWith(
            `${signature}<x:Subject xmlns:x="urn:oasis:names:tc:SAML:2.0:assertion"/>${"<saml:Subject />".repeat(20)}`,
          ),
          "a repeated statement": responseWith(signature + "<saml:AuthnStatement/>".repeat(21)),
          "many attributes": responseWith(signature + "<saml:Attribute/>".repeat(101)),
          "many comments": responseWith(signature + "<!---->".repeat(2000)),
          "many references": responseWith(signatureWith(3, 1)),
          "many signatures": responseWith(signature + signature, signature),
          "many transforms": responseWith(signatureWith(1, 5)),
          "many values": responseWith(signature + "<saml:AttributeValue/>".repeat(501)),
          "much text": responseWith(signature + "x".repeat(48 * 1024)),
        };
        for (const [name, response] of Object.entries(slow)) {
          expect([name, await post(workspace, response)]).toEqual([
            name,
            "saml_response_too_large",
          ]);
        }

        // At the limits, it is the signature that is wrong.
        const namespaces = Array.from(
          { length: 20 },
          (_, index) => ` xmlns:p${String(index)}="urn:${"n".repeat(196)}"`,
        ).join("");
        const allowed = responseWith(
          `${signature}${children(70)}${"<saml:AuthnStatement/>".repeat(20)}<saml:AttributeStatement>${"<saml:Attribute/>".repeat(99)}<saml:Attribute>${'<p1:AttributeValue p2:a="" p3:a=""/>'.repeat(500)}</saml:Attribute></saml:AttributeStatement>`,
          signature,
          namespaces,
        );
        const startedAt = performance.now();
        expect(await post(workspace, allowed)).toBe("saml_error");
        // About 20 ms. Before these limits, a response this size took more than 10 seconds.
        expect(performance.now() - startedAt).toBeLessThan(2000);
      });
    }).pipe(Effect.scoped),
  );

  it.live("does not include one that lists hundreds of groups", () =>
    Effect.gen(function* () {
      const { app, idp, owner } = yield* samlWorkspace;
      yield* Effect.promise(async () => {
        const browser = app.newBrowser();
        await idp.signIn(browser, owner.workspaceId, {
          email: `groups@${DOMAIN}`,
          groups: Array.from({ length: 400 }, () => crypto.randomUUID()),
          nameId: "groups-1",
        });
        expect((await browser.session()).user?.email).toBe(`groups@${DOMAIN}`);
      });
    }).pipe(Effect.scoped),
  );
});

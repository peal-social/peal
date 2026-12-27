import type { KeyObject } from "node:crypto";
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { expect } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpHeaders from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import type { AuthServiceShape } from "../src/auth/AuthService.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import {
  PealBetterAuth,
  PealBetterAuthLive,
  SamlDnsTxtResolver,
} from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfigValues } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import type { WorkspaceMembershipRecord } from "../src/db/OperationalStoreTypes.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import type { MailerShape } from "../src/mail/Mailer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive, eraseWorkspaceCascade } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const API_URL = "https://api.peal.example";
export const APP_URL = "https://app.peal.example";
export const PASSWORD = "SyntheticPassword!2026";

const SessionBody = Schema.Struct({
  authenticated: Schema.Boolean,
  user: Schema.NullOr(
    Schema.Struct({ email: Schema.String, emailVerified: Schema.Boolean, id: Schema.String }),
  ),
  workspaces: Schema.Array(Schema.Struct({ id: Schema.String, role: Schema.String })),
});

const SamlBody = Schema.Struct({
  saml: Schema.Struct({ domainVerified: Schema.Boolean, verificationToken: Schema.String }),
});

const VerifyBody = Schema.Struct({ verified: Schema.Boolean });
const BootstrapBody = Schema.Struct({ workspaceId: Schema.String });

/** Reads a JSON response body with a schema, so tests never touch an untyped value. */
export const readJson = async <A>(response: Response, schema: Schema.Decoder<A>): Promise<A> =>
  Schema.decodeUnknownSync(schema)(await response.json());

/** One browser with its own cookies, talking to the app over its public HTTP routes. */
export class TestBrowser {
  private readonly cookies = new Map<string, string>();
  private readonly handler: (request: Request) => Promise<Response>;

  constructor(handler: (request: Request) => Promise<Response>) {
    this.handler = handler;
  }

  cookieHeader(): string {
    return Array.from(this.cookies, ([name, value]) => `${name}=${value}`).join("; ");
  }

  async send(
    path: string,
    init: {
      readonly body?: Schema.Json;
      readonly form?: Readonly<Record<string, string>>;
      readonly headers?: Readonly<Record<string, string>>;
      readonly method?: string;
    } = {},
  ): Promise<Response> {
    const headers = new globalThis.Headers({ origin: APP_URL, ...init.headers });
    if (this.cookies.size > 0) {
      headers.set("cookie", this.cookieHeader());
    }
    let body: string | undefined;
    if (init.form !== undefined) {
      headers.set("content-type", "application/x-www-form-urlencoded");
      body = new URLSearchParams(init.form).toString();
    } else if (init.body !== undefined) {
      if (!headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }
      body = JSON.stringify(init.body);
    }
    const response = await this.handler(
      new Request(new URL(path, API_URL).href, {
        ...(body !== undefined ? { body } : {}),
        headers,
        method: init.method ?? (body !== undefined ? "POST" : "GET"),
      }),
    );
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (value.length === 0 || attributes.some((attr) => /^\s*max-age=0$/iu.test(attr))) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }

    return response;
  }

  async session() {
    return await readJson(await this.send("/api/session"), SessionBody);
  }
}

/** The full app on memory stores, or on PostgreSQL for the auth and operational tables. */
export const makeIdentityApp = (
  options: {
    readonly config?: Partial<ServerConfigValues>;
    /** Database connections of the app, 8 unless given. */
    readonly connections?: number;
    readonly postgresUrl?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const dnsTxt = new Map<string, readonly (readonly string[])[]>();
    const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
    const payments = makePaymentProviderMemory();
    const adExec = makeAdExecutorMemory();
    const sql =
      options.postgresUrl === undefined
        ? undefined
        : makePostgresSqlLayer(Redacted.make(options.postgresUrl), options.connections ?? 8);
    const storage =
      sql === undefined
        ? OperationalStoreMemory
        : Layer.mergeAll(sql, OperationalStorePostgres.pipe(Layer.provide(sql)));
    const baseInfra = Layer.mergeAll(
      ServerConfigTest({
        apiUrl: API_URL,
        appUrl: APP_URL,
        billingEnabled: false,
        ...options.config,
      }),
      fakeHttp,
      storage,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      Layer.succeed(SamlDnsTxtResolver, async (host) => dnsTxt.get(host) ?? []),
      SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
      AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    );
    const authAndVault = Layer.mergeAll(
      PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
      TokenVaultLive.pipe(Layer.provide(baseInfra)),
    );
    const fullInfra = Layer.mergeAll(
      baseInfra,
      authAndVault,
      AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
      AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
    );
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureCascadeLive,
      ReconnectAlertsLive,
      payments.layer,
      PublishDispatcherLive,
      adExec.layer,
    ).pipe(Layer.provide(fullInfra));
    const context = yield* Layer.build(
      Layer.mergeAll(
        fullInfra,
        externals,
        makePealRuntimeInMemory().layer.pipe(Layer.provide(externals)),
      ),
    );
    const services = Layer.succeedContext(context);
    const startServer = () => {
      const web = HttpRouter.toWebHandler(PealFullServerRoutes.pipe(Layer.provide(services)), {
        disableLogger: true,
      });

      return Effect.addFinalizer(() => Effect.promise(web.dispose)).pipe(Effect.as(web.handler));
    };
    const handler = yield* startServer();
    const betterAuth = Context.get(context, PealBetterAuth);
    const store = Context.get(context, OperationalStore);
    const mailer = Context.get(context, Mailer);
    const { adapter } = yield* Effect.promise(() => betterAuth.auth.$context);

    const auth = Context.get(context, AuthService);
    const flows = makeIdentityFlows({ adapter, auth, dnsTxt, handler, mailer, startServer, store });

    return {
      ...flows,
      betterAuth,
      eraseWorkspace: (workspaceId: string) =>
        eraseWorkspaceCascade({ workspaceId }).pipe(Effect.provideContext(context)),
      store,
    };
  });

const makeIdentityFlows = <Server, Adapter>(deps: {
  readonly adapter: Adapter;
  readonly auth: AuthServiceShape;
  readonly dnsTxt: Map<string, readonly (readonly string[])[]>;
  readonly handler: (request: Request) => Promise<Response>;
  readonly mailer: MailerShape;
  readonly startServer: Server;
  readonly store: OperationalStoreShape;
}) => {
  const { adapter, auth, dnsTxt, handler, mailer, startServer, store } = deps;

  const signUp = async (email: string) => {
    const browser = new TestBrowser(handler);
    const response = await browser.send("/api/auth/sign-up/email", {
      body: { email, name: "Synthetic Person", password: PASSWORD },
    });
    expect(response.status).toBe(200);
    if (!(await browser.session()).authenticated) {
      await openVerificationMail(email, browser);
    }
    const userId = (await browser.session()).user?.id ?? "";
    expect(userId.length).toBeGreaterThan(0);

    return { browser, email, userId };
  };

  const sentMail = () => Effect.runPromise(mailer.getSentEmails);

  const membershipOf = (workspaceId: string, userId: string) =>
    Effect.runPromise(store.getMembership(workspaceId, userId));

  const saveMembership = (row: WorkspaceMembershipRecord) =>
    Effect.runPromise(store.upsertMembership(row));

  /** Who the server believes is behind this browser's cookies. */
  const actorOf = (browser: TestBrowser) =>
    Effect.runPromise(
      auth.resolveHeaders(HttpHeaders.fromInput({ cookie: browser.cookieHeader() })),
    );

  /** Opens the newest verification link Peal mailed to `email`, in the given browser. */
  const openVerificationMail = async (email: string, browser: TestBrowser) => {
    const sent = await sentMail();
    const mail = sent.findLast((item) => item.to === email && item.email.kind === "verifyEmail");
    if (mail === undefined || mail.email.kind !== "verifyEmail") {
      throw new Error(`No verification mail was sent to ${email}`);
    }
    const url = new URL(mail.email.verifyUrl);

    return await browser.send(`${url.pathname}${url.search}`);
  };

  const signUpOwner = async (email: string, slug: string) => {
    const owner = await signUp(email);
    const created = await owner.browser.send("/api/workspaces/bootstrap", {
      body: { name: "Synthetic Workspace", slug },
    });
    expect(created.status).toBe(201);
    const { workspaceId } = await readJson(created, BootstrapBody);

    return { ...owner, workspaceId };
  };

  const putSaml = async (browser: TestBrowser, workspaceId: string, body: Schema.Json) => {
    const response = await browser.send(`/api/enterprise/${workspaceId}/saml`, {
      body,
      method: "PUT",
    });
    expect(response.status).toBe(200);

    return (await readJson(response, SamlBody)).saml;
  };

  const checkDomain = async (browser: TestBrowser, workspaceId: string) => {
    const response = await browser.send(`/api/enterprise/${workspaceId}/saml/verify-domain`, {
      body: {},
    });
    expect(response.status).toBe(200);

    return (await readJson(response, VerifyBody)).verified;
  };

  /** Publishes the TXT record for the saved domain, as someone with DNS access would. */
  const publishTxtAndVerify = async (
    browser: TestBrowser,
    {
      domain,
      token,
      workspaceId,
    }: { readonly domain: string; readonly token: string; readonly workspaceId: string },
  ) => {
    dnsTxt.set(`_peal-sso-verify.${domain}`, [[token]]);
    expect(await checkDomain(browser, workspaceId)).toBe(true);
  };

  const rotateScimToken = async (browser: TestBrowser, workspaceId: string) =>
    await browser.send(`/api/enterprise/${workspaceId}/scim/rotate-token`, { body: {} });

  /** Sends a request the way an identity provider does: bearer token, no cookies. */
  const scim = async (
    path: string,
    {
      body,
      method,
      token,
    }: { readonly body?: Schema.Json; readonly method: string; readonly token: string },
  ) =>
    await new TestBrowser(handler).send(`/api/auth/scim/v2${path}`, {
      ...(body !== undefined ? { body } : {}),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/scim+json" },
      method,
    });

  return {
    actorOf,
    adapter,
    checkDomain,
    dnsTxt,
    membershipOf,
    newBrowser: () => new TestBrowser(handler),
    openVerificationMail,
    publishTxtAndVerify,
    putSaml,
    rotateScimToken,
    saveMembership,
    scim,
    sentMail,
    signUp,
    signUpOwner,
    startServer,
  };
};

// --- A synthetic SAML identity provider -----------------------------------------------------

const der = (tag: number, ...parts: readonly Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts);
  // Long form with two length bytes, unless the length fits in one.
  const size =
    body.length < 128 ? [body.length] : [0x82, Math.floor(body.length / 256), body.length % 256];

  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};

/** A minimal self-signed X.509 certificate for a key made at test time. */
const selfSignedCertificate = (publicKey: KeyObject, privateKey: KeyObject): string => {
  const sha256WithRsa = der(
    0x30,
    Buffer.from("06092a864886f70d01010b", "hex"),
    Buffer.from("0500", "hex"),
  );
  const name = der(
    0x30,
    der(0x31, der(0x30, Buffer.from("0603550403", "hex"), der(0x0c, Buffer.from("idp.example")))),
  );
  const tbs = der(
    0x30,
    der(0xa0, Buffer.from("020102", "hex")),
    Buffer.from("020101", "hex"),
    sha256WithRsa,
    name,
    der(0x30, der(0x17, Buffer.from("200101000000Z")), der(0x17, Buffer.from("491231235959Z"))),
    name,
    publicKey.export({ format: "der", type: "spki" }),
  );
  const signature = createSign("RSA-SHA256").update(tbs).sign(privateKey);
  const cert = der(0x30, tbs, sha256WithRsa, der(0x03, Buffer.from([0]), signature));

  return `-----BEGIN CERTIFICATE-----\n${cert.toString("base64")}\n-----END CERTIFICATE-----`;
};

const SsoStart = Schema.Struct({ url: Schema.String });

/** An identity provider whose operator can assert any subject and any email address. */
export const makeIdentityProvider = (host: string) => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const issuer = `https://${host}`;
  const samlSettings = {
    certificate: selfSignedCertificate(publicKey, privateKey),
    entryPoint: `${issuer}/sso`,
    issuer,
  };

  const signIn = async (
    browser: TestBrowser,
    workspaceId: string,
    subject: {
      readonly email: string;
      readonly groups?: readonly string[];
      readonly nameId: string;
    },
  ): Promise<Response> => {
    const providerId = `peal_${workspaceId}`;
    const started = await browser.send("/api/auth/sign-in/sso", {
      body: { callbackURL: `${APP_URL}/`, errorCallbackURL: `${APP_URL}/login`, providerId },
    });
    expect(started.status).toBe(200);
    const redirect = new URL((await readJson(started, SsoStart)).url);
    const request = inflateRawSync(
      Buffer.from(redirect.searchParams.get("SAMLRequest") ?? "", "base64"),
    ).toString();
    const requestId = /\bID="([^"]+)"/u.exec(request)?.[1] ?? "";
    const acs = `${API_URL}/api/auth/sso/saml2/sp/acs/${providerId}`;
    const audience = `${API_URL}/api/auth/sso/saml2/sp/${providerId}`;
    const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
    const id = `_${crypto.randomUUID()}`;

    // Written in exclusive canonical form, so the text can be digested and signed as it stands.
    const issuerXml = `<saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">${issuer}</saml:Issuer>`;
    const nestedIssuer = `<saml:Issuer>${issuer}</saml:Issuer>`;
    const assertionOpen = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id}" IssueInstant="${at(0)}" Version="2.0">`;
    const groupValues = (subject.groups ?? [])
      .map((group) => `<saml:AttributeValue>${group}</saml:AttributeValue>`)
      .join("");
    const groups =
      groupValues.length > 0 ? `<saml:Attribute Name="groups">${groupValues}</saml:Attribute>` : "";
    const assertionBody = `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">${subject.nameId}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="${requestId}" NotOnOrAfter="${at(300_000)}" Recipient="${acs}"></saml:SubjectConfirmationData></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${at(-60_000)}" NotOnOrAfter="${at(300_000)}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${at(0)}" SessionIndex="${id}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${subject.email}</saml:AttributeValue></saml:Attribute>${groups}</saml:AttributeStatement></saml:Assertion>`;
    const digest = createHash("sha256")
      .update(`${assertionOpen}${nestedIssuer}${assertionBody}`)
      .digest("base64");
    const signedInfoBody = `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></ds:SignatureMethod><ds:Reference URI="#${id}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></ds:Transform><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;
    const signatureValue = createSign("RSA-SHA256")
      .update(`<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${signedInfoBody}`)
      .sign(privateKey, "base64");
    const certBody = samlSettings.certificate.replaceAll(/-----[^-]+-----|\s/gu, "");
    const signature = `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo>${signedInfoBody}<ds:SignatureValue>${signatureValue}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certBody}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>`;
    const response = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" Destination="${acs}" ID="_${crypto.randomUUID()}" InResponseTo="${requestId}" IssueInstant="${at(0)}" Version="2.0">${issuerXml}<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"></samlp:StatusCode></samlp:Status>${assertionOpen}${nestedIssuer}${signature}${assertionBody}</samlp:Response>`;

    return await browser.send(acs, {
      form: {
        RelayState: redirect.searchParams.get("RelayState") ?? "",
        SAMLResponse: Buffer.from(response).toString("base64"),
      },
    });
  };

  return { samlSettings, signIn };
};

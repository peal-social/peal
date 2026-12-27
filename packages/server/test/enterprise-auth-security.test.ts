import { describe, expect, it } from "@effect/vitest";
import { CreateWorkspace, PealApi } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import {
  PealBetterAuth,
  PealBetterAuthLive,
  SamlDnsTxtResolver,
} from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogService, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const API_URL = "https://api.peal.example";
const APP_URL = "https://app.peal.example";
const VALID_CERT = "-----BEGIN CERTIFICATE-----\nSYNTHETICTESTCERTDATA\n-----END CERTIFICATE-----";

interface StoreFaultFlags {
  failDeleteMembership: boolean;
  failGetSamlConfig: boolean;
  failGetScimConfig: boolean;
  failRevokeApiKey: boolean;
  failSaveMemberProfile: boolean;
}

const SsoProviderRowSchema = Schema.Struct({
  domain: Schema.String,
  domainVerified: Schema.optional(Schema.NullOr(Schema.Boolean)),
  providerId: Schema.String,
});

const SamlPutResponseSchema = Schema.Struct({
  registrationWarning: Schema.optional(Schema.String),
  saml: Schema.Struct({
    domain: Schema.String,
    domainVerified: Schema.Boolean,
    enabled: Schema.Boolean,
    providerId: Schema.String,
    verificationToken: Schema.String,
  }),
});

const SamlVerifyResponseSchema = Schema.Struct({
  domain: Schema.String,
  registrationWarning: Schema.optional(Schema.String),
  verified: Schema.Boolean,
});

const ApiKeyCreateResponseSchema = Schema.Struct({
  apiKey: Schema.Struct({
    id: Schema.String,
  }),
  secret: Schema.String,
});

const ScimRotateResponseSchema = Schema.Struct({
  token: Schema.String,
});

const ScimUserResourceSchema = Schema.Struct({
  active: Schema.Boolean,
  id: Schema.String,
});

const SignUpResponseSchema = Schema.Struct({
  user: Schema.Struct({
    email: Schema.String,
    id: Schema.String,
  }),
});

const makeFaultableStoreLayer = (flags: StoreFaultFlags) =>
  Layer.effect(
    OperationalStore,
    Effect.gen(function* () {
      const inner = yield* OperationalStore;
      const wrapped: OperationalStoreShape = {
        ...inner,
        deleteMembership: (workspaceId, userId) =>
          flags.failDeleteMembership
            ? Effect.fail(
                new OperationalStoreError({ reason: "injected deleteMembership failure" }),
              )
            : inner.deleteMembership(workspaceId, userId),
        getSamlConfig: (workspaceId) =>
          flags.failGetSamlConfig
            ? Effect.fail(new OperationalStoreError({ reason: "injected getSamlConfig failure" }))
            : inner.getSamlConfig(workspaceId),
        getScimConfig: (workspaceId) =>
          flags.failGetScimConfig
            ? Effect.fail(new OperationalStoreError({ reason: "injected getScimConfig failure" }))
            : inner.getScimConfig(workspaceId),
        revokeApiKey: (workspaceId, id) =>
          flags.failRevokeApiKey
            ? Effect.fail(new OperationalStoreError({ reason: "injected revokeApiKey failure" }))
            : inner.revokeApiKey(workspaceId, id),
        saveMemberProfile: (record) =>
          flags.failSaveMemberProfile
            ? Effect.fail(
                new OperationalStoreError({ reason: "injected saveMemberProfile failure" }),
              )
            : inner.saveMemberProfile(record),
      };

      return wrapped;
    }),
  ).pipe(Layer.provide(OperationalStoreMemory));

const buildHarness = (options?: {
  readonly dnsTxtByHost?: Map<string, readonly (readonly string[])[]>;
  readonly nodeEnv?: string;
}) =>
  Effect.gen(function* () {
    const flags: StoreFaultFlags = {
      failDeleteMembership: false,
      failGetSamlConfig: false,
      failGetScimConfig: false,
      failRevokeApiKey: false,
      failSaveMemberProfile: false,
    };
    const dnsTxtByHost = options?.dnsTxtByHost ?? new Map<string, readonly (readonly string[])[]>();
    const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
    const config = ServerConfigTest({
      apiUrl: API_URL,
      appUrl: APP_URL,
      billingEnabled: true,
      ...(options?.nodeEnv !== undefined ? { nodeEnv: options.nodeEnv } : {}),
    });
    const runtimeHarness = makePealRuntimeInMemory();
    const payments = makePaymentProviderMemory();
    const adExec = makeAdExecutorMemory();

    const baseInfra = Layer.mergeAll(
      config,
      fakeHttp,
      makeFaultableStoreLayer(flags),
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      Layer.succeed(SamlDnsTxtResolver, async (host) => dnsTxtByHost.get(host) ?? []),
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
    const appLayer = Layer.mergeAll(
      fullInfra,
      externals,
      runtimeHarness.layer.pipe(Layer.provide(externals)),
    );

    const sharedContext = yield* Layer.build(appLayer);
    const sharedLayer = Layer.succeedContext(sharedContext);
    const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
    const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, {
      disableLogger: true,
    });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    return {
      flags,
      handler,
      sharedLayer,
    };
  });

const seedOwner = (
  workspaceId: WorkspaceId,
  {
    email,
    token,
    userId,
  }: { readonly email: string; readonly token: string; readonly userId: UserId },
) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const store = yield* OperationalStore;
    const betterAuth = yield* PealBetterAuth;
    const context = yield* Effect.promise(() => betterAuth.auth.$context);
    yield* Effect.promise(() =>
      context.adapter.create({
        data: {
          createdAt: new Date(),
          email,
          emailVerified: true,
          id: userId,
          name: "Workspace Owner",
          updatedAt: new Date(),
        },
        forceAllowId: true,
        model: "user",
      }),
    );
    yield* store.upsertMembership({
      email,
      mfaEnabled: true,
      name: "Workspace Owner",
      role: "owner",
      userId,
      workspaceId,
    });
    yield* auth.registerSession({
      email,
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token,
      userId,
      workspaceId,
    });
  });

/** Directory sync needs a real workspace with a verified domain. */
const prepareDirectorySync = (workspaceId: WorkspaceId, ownerId: UserId, domain: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const store = yield* OperationalStore;
    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Directory",
        ownerId,
        slug: "directory",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: yield* auth.internalSystemHeaders("test") },
    );
    const existing = yield* store.getSamlConfig(workspaceId);
    yield* store.upsertSamlConfig({
      acsUrl: "",
      certificate: "",
      enabled: false,
      entityId: "",
      issuer: "",
      metadataUrl: "",
      providerId: `peal_${workspaceId}`,
      ...existing,
      domain,
      domainVerified: true,
      workspaceId,
    });
  });

const decodeJson = <A>(response: Response, schema: Schema.Decoder<A>): Effect.Effect<A> =>
  Effect.promise(() => response.json()).pipe(
    Effect.map((raw) => Schema.decodeUnknownSync(schema)(raw)),
  );

const findSsoProviderRow = (providerId: string) =>
  Effect.gen(function* () {
    const betterAuth = yield* PealBetterAuth;
    const context = yield* Effect.promise(() => betterAuth.auth.$context);
    const raw = yield* Effect.promise(() =>
      context.adapter.findOne<object>({
        model: "ssoProvider",
        where: [{ field: "providerId", value: providerId }],
      }),
    );
    if (raw === null) {
      return null;
    }

    return Schema.decodeUnknownSync(SsoProviderRowSchema)(raw);
  });

describe("Enterprise Auth Security Regressions", () => {
  it.live(
    "prevents verifying an unowned SAML domain via stale ssoProvider rows and deletes provider on failed registration or cleared domain",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const dnsTxtByHost = new Map<string, readonly (readonly string[])[]>();
          const { handler, sharedLayer } = yield* buildHarness({ dnsTxtByHost });

          yield* Effect.gen(function* () {
            const workspaceId = WorkspaceId.make("ws_saml_swap");
            const ownerId = UserId.make("usr_saml_owner");
            const providerId = `peal_${workspaceId}`;
            const token = "tok_saml_owner";
            const samlUrl = `${API_URL}/api/enterprise/${workspaceId}/saml`;
            const authHeaders = {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            };

            yield* seedOwner(workspaceId, { email: "owner@owned.example", token, userId: ownerId });

            // 1. Register SAML for an unowned domain with valid certificate -> no ssoProvider row until it is proven.
            const firstPutRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({
                    certificate: VALID_CERT,
                    domain: "unowned.example",
                    enabled: true,
                    entryPoint: "https://idp.owned.example/sso",
                    issuer: "https://idp.owned.example",
                  }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(firstPutRes.status).toBe(200);
            const firstPut = yield* decodeJson(firstPutRes, SamlPutResponseSchema);
            expect(firstPut.registrationWarning).toBeUndefined();
            const firstRow = yield* findSsoProviderRow(providerId);
            expect(firstRow).toBeNull();

            // 2. Switch domain to owned.example with blank certificate -> registration fails and MUST delete stale ssoProvider row.
            const secondPutRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({
                    certificate: "",
                    domain: "owned.example",
                    enabled: true,
                  }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(secondPutRes.status).toBe(200);
            const secondPut = yield* decodeJson(secondPutRes, SamlPutResponseSchema);
            expect(secondPut.registrationWarning).toBeDefined();
            expect(secondPut.saml.domain).toBe("owned.example");
            const secondRow = yield* findSsoProviderRow(providerId);
            expect(secondRow).toBeNull();

            // 3. Verify DNS for owned.example -> ssoProvider MUST remain absent (never marking unowned.example verified).
            dnsTxtByHost.set("_peal-sso-verify.owned.example", [
              [secondPut.saml.verificationToken],
            ]);
            const verifyRes = yield* Effect.promise(() =>
              handler(
                new Request(`${samlUrl}/verify-domain`, {
                  body: JSON.stringify({}),
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(verifyRes.status).toBe(200);
            const verifyBody = yield* decodeJson(verifyRes, SamlVerifyResponseSchema);
            expect(verifyBody.verified).toBe(true);
            expect(verifyBody.domain).toBe("owned.example");
            const rowAfterVerify = yield* findSsoProviderRow(providerId);
            expect(rowAfterVerify).toBeNull();

            // 4. Even if a stale mismatched ssoProvider row exists directly in Better Auth,
            //    verifySamlDomainDns is a pure DNS check and never mutates ssoProvider,
            //    and POST /verify-domain deletes or replaces it with the verified domain.
            const betterAuth = yield* PealBetterAuth;
            const context = yield* Effect.promise(() => betterAuth.auth.$context);
            yield* Effect.promise(() =>
              context.adapter.create({
                data: {
                  domain: "unowned.example",
                  domainVerified: false,
                  issuer: "https://idp.owned.example",
                  organizationId: workspaceId,
                  providerId,
                  samlConfig: "{}",
                  userId: ownerId,
                },
                model: "ssoProvider",
              }),
            );

            const pureDnsOutcome = yield* betterAuth.verifySamlDomainDns({
              domain: "owned.example",
              expectedToken: secondPut.saml.verificationToken,
            });
            expect(pureDnsOutcome.verified).toBe(true);
            const afterPureDns = yield* findSsoProviderRow(providerId);
            expect(afterPureDns?.domain).toBe("unowned.example");
            expect(afterPureDns?.domainVerified).toBe(false);

            const verifyWithStaleRes = yield* Effect.promise(() =>
              handler(
                new Request(`${samlUrl}/verify-domain`, {
                  body: JSON.stringify({}),
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(verifyWithStaleRes.status).toBe(200);
            const rowAfterStaleVerify = yield* findSsoProviderRow(providerId);
            expect(rowAfterStaleVerify).toBeNull();

            // 5. Clearing SAML domain while enabled MUST also delete the Better Auth ssoProvider row.
            const validPutRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({
                    certificate: VALID_CERT,
                    domain: "owned.example",
                    enabled: true,
                    entryPoint: "https://idp.owned.example/sso",
                    issuer: "https://idp.owned.example",
                  }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(validPutRes.status).toBe(200);
            // The new identity provider needs its own DNS proof before anyone can sign in with it.
            const validPut = yield* decodeJson(validPutRes, SamlPutResponseSchema);
            const unprovenRow = yield* findSsoProviderRow(providerId);
            expect(unprovenRow).toBeNull();
            dnsTxtByHost.set("_peal-sso-verify.owned.example", [[validPut.saml.verificationToken]]);
            const reverifyRes = yield* Effect.promise(() =>
              handler(
                new Request(`${samlUrl}/verify-domain`, {
                  body: JSON.stringify({}),
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(reverifyRes.status).toBe(200);
            const activeRow = yield* findSsoProviderRow(providerId);
            expect(activeRow?.domain).toBe("owned.example");
            expect(activeRow?.domainVerified).toBe(true);

            const clearDomainRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({
                    domain: "",
                    enabled: true,
                  }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(clearDomainRes.status).toBe(200);
            const rowAfterClear = yield* findSsoProviderRow(providerId);
            expect(rowAfterClear).toBeNull();
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "propagates errors on API key revocation, SAML disable, and SCIM deactivation instead of reporting success",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { flags, handler, sharedLayer } = yield* buildHarness();

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const betterAuth = yield* PealBetterAuth;
            const workspaceId = WorkspaceId.make("ws_revocation_errors");
            const ownerId = UserId.make("usr_revocation_owner");
            const token = "tok_revocation_owner";
            const authHeaders = {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            };

            yield* seedOwner(workspaceId, {
              email: "owner@revocation.example",
              token,
              userId: ownerId,
            });

            // 1. API key revocation propagates OperationalStoreError (503) instead of returning { revoked: true }.
            const createKeyRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/enterprise/${workspaceId}/api-keys`, {
                  body: JSON.stringify({
                    name: "Automation Key",
                    scopes: ["workspace:read"],
                  }),
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(createKeyRes.status).toBe(201);
            const createdKey = yield* decodeJson(createKeyRes, ApiKeyCreateResponseSchema);

            flags.failRevokeApiKey = true;
            const failedRevokeRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${API_URL}/api/enterprise/${workspaceId}/api-keys/${createdKey.apiKey.id}`,
                  {
                    headers: authHeaders,
                    method: "DELETE",
                  },
                ),
              ),
            );
            expect(failedRevokeRes.status).toBe(503);
            const failedRevoke = yield* Effect.promise(() => failedRevokeRes.text());
            expect(failedRevoke).not.toContain("injected");

            // Key is still active when store revocation failed.
            const stillValidExit = yield* Effect.exit(
              auth.resolveHeaders(
                Headers.fromInput({ authorization: `Bearer ${createdKey.secret}` }),
              ),
            );
            expect(Exit.isSuccess(stillValidExit)).toBe(true);

            flags.failRevokeApiKey = false;
            const okRevokeRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${API_URL}/api/enterprise/${workspaceId}/api-keys/${createdKey.apiKey.id}`,
                  {
                    headers: authHeaders,
                    method: "DELETE",
                  },
                ),
              ),
            );
            expect(okRevokeRes.status).toBe(200);
            const revokedExit = yield* Effect.exit(
              auth.resolveHeaders(
                Headers.fromInput({ authorization: `Bearer ${createdKey.secret}` }),
              ),
            );
            expect(Exit.isFailure(revokedExit)).toBe(true);

            // 2. SAML disable surfaces adapter errors as 503 instead of swallowing them.
            const samlUrl = `${API_URL}/api/enterprise/${workspaceId}/saml`;
            const enableSamlRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({
                    certificate: VALID_CERT,
                    domain: "revocation.example",
                    enabled: true,
                    entryPoint: "https://idp.revocation.example/sso",
                    issuer: "https://idp.revocation.example",
                  }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(enableSamlRes.status).toBe(200);

            const context = yield* Effect.promise(() => betterAuth.auth.$context);
            const originalDeleteMany = context.adapter.deleteMany;
            let failSsoDelete = true;
            context.adapter.deleteMany = async (params) => {
              if (failSsoDelete && params.model === "ssoProvider") {
                throw new Error("injected ssoProvider deleteMany failure");
              }

              return await originalDeleteMany(params);
            };

            const disableExit = yield* Effect.exit(
              betterAuth.disableSamlProvider(`peal_${workspaceId}`),
            );
            expect(Exit.isFailure(disableExit)).toBe(true);

            const failedDisableRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({ enabled: false }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(failedDisableRes.status).toBe(503);
            const failedDisable = yield* Effect.promise(() => failedDisableRes.text());
            expect(failedDisable).not.toContain("injected");
            expect((yield* store.getSamlConfig(workspaceId))?.enabled).toBe(true);

            failSsoDelete = false;
            context.adapter.deleteMany = originalDeleteMany;
            const okDisableRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({ enabled: false }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(okDisableRes.status).toBe(200);
            expect((yield* store.getSamlConfig(workspaceId))?.enabled).toBe(false);

            // 3. SCIM user deactivation propagates deleteMembership errors (500) so IdP retries.
            yield* prepareDirectorySync(workspaceId, ownerId, "revocation.example");
            const rotateRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/enterprise/${workspaceId}/scim/rotate-token`, {
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(rotateRes.status).toBe(200);
            const rotatedScim = yield* decodeJson(rotateRes, ScimRotateResponseSchema);
            const scimToken = rotatedScim.token;

            const scimHeaders = {
              authorization: `Bearer ${scimToken}`,
              "content-type": "application/scim+json",
            };
            const createScimUserRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/scim/v2/Users`, {
                  body: JSON.stringify({
                    active: true,
                    displayName: "Provisioned Member",
                    emails: [{ primary: true, value: "member@revocation.example" }],
                    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
                    userName: "member@revocation.example",
                  }),
                  headers: scimHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(createScimUserRes.status).toBe(201);
            const scimUser = yield* decodeJson(createScimUserRes, ScimUserResourceSchema);
            const membersBefore = yield* store.listWorkspaceMembers(workspaceId);
            const provisionedMember = membersBefore.find(
              (member) => member.email === "member@revocation.example",
            );
            expect(provisionedMember).toBeDefined();
            expect(provisionedMember?.mfaEnabled).toBe(false);
            expect(provisionedMember?.role).toBe("editor");
            const provisionedUserId = provisionedMember?.userId ?? "";

            flags.failDeleteMembership = true;
            const failedDeactivateRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/scim/v2/Users/${scimUser.id}`, {
                  body: JSON.stringify({
                    Operations: [{ op: "replace", path: "active", value: false }],
                    schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
                  }),
                  headers: scimHeaders,
                  method: "PATCH",
                }),
              ),
            );
            expect(failedDeactivateRes.status).toBe(500);

            flags.failDeleteMembership = false;
            const okDeactivateRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/scim/v2/Users/${scimUser.id}`, {
                  body: JSON.stringify({
                    Operations: [{ op: "replace", path: "active", value: false }],
                    schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
                  }),
                  headers: scimHeaders,
                  method: "PATCH",
                }),
              ),
            );
            expect(okDeactivateRes.status).toBe(200);
            const membersAfter = yield* store.listWorkspaceMembers(workspaceId);
            expect(membersAfter.some((member) => member.userId === provisionedUserId)).toBe(false);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "propagates store read errors instead of demoting SCIM owners, resetting SAML verification, or wiping SCIM tokens",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const dnsTxtByHost = new Map<string, readonly (readonly string[])[]>();
          const { flags, handler, sharedLayer } = yield* buildHarness({ dnsTxtByHost });

          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const workspaceId = WorkspaceId.make("ws_read_errors");
            const ownerId = UserId.make("usr_read_owner");
            const token = "tok_read_owner";
            const authHeaders = {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            };

            yield* seedOwner(workspaceId, {
              email: "owner@readerr.example",
              token,
              userId: ownerId,
            });

            // 1. SAML PUT and verify-domain return 503 on getSamlConfig read error without resetting domainVerified.
            const samlUrl = `${API_URL}/api/enterprise/${workspaceId}/saml`;
            const samlPutRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({
                    certificate: VALID_CERT,
                    domain: "readerr.example",
                    enabled: true,
                    entryPoint: "https://idp.readerr.example/sso",
                    issuer: "https://idp.readerr.example",
                  }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(samlPutRes.status).toBe(200);
            const samlPutBody = yield* decodeJson(samlPutRes, SamlPutResponseSchema);

            dnsTxtByHost.set("_peal-sso-verify.readerr.example", [
              [samlPutBody.saml.verificationToken],
            ]);
            const samlVerifyRes = yield* Effect.promise(() =>
              handler(
                new Request(`${samlUrl}/verify-domain`, {
                  body: JSON.stringify({}),
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(samlVerifyRes.status).toBe(200);
            expect((yield* store.getSamlConfig(workspaceId))?.domainVerified).toBe(true);

            flags.failGetSamlConfig = true;
            const failedSamlPutRes = yield* Effect.promise(() =>
              handler(
                new Request(samlUrl, {
                  body: JSON.stringify({ enabled: true }),
                  headers: authHeaders,
                  method: "PUT",
                }),
              ),
            );
            expect(failedSamlPutRes.status).toBe(503);

            const failedSamlVerifyRes = yield* Effect.promise(() =>
              handler(
                new Request(`${samlUrl}/verify-domain`, {
                  body: JSON.stringify({}),
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(failedSamlVerifyRes.status).toBe(503);

            flags.failGetSamlConfig = false;
            const preservedSaml = yield* store.getSamlConfig(workspaceId);
            expect(preservedSaml?.domain).toBe("readerr.example");
            expect(preservedSaml?.domainVerified).toBe(true);
            expect(preservedSaml?.certificate).toBe(VALID_CERT);

            // 2. SCIM toggle and rotate-token return 503 on getScimConfig read error without wiping tokenHash.
            yield* prepareDirectorySync(workspaceId, ownerId, "readerr.example");
            const rotateRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/enterprise/${workspaceId}/scim/rotate-token`, {
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(rotateRes.status).toBe(200);
            const rotatedScim = yield* decodeJson(rotateRes, ScimRotateResponseSchema);
            const scimToken = rotatedScim.token;
            const originalScim = yield* store.getScimConfig(workspaceId);
            expect(originalScim?.tokenHash.length).toBeGreaterThan(10);

            flags.failGetScimConfig = true;
            const failedToggleRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/enterprise/${workspaceId}/scim/toggle`, {
                  body: JSON.stringify({ enabled: false }),
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(failedToggleRes.status).toBe(503);

            const failedRotateRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/enterprise/${workspaceId}/scim/rotate-token`, {
                  headers: authHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(failedRotateRes.status).toBe(503);

            flags.failGetScimConfig = false;
            const preservedScim = yield* store.getScimConfig(workspaceId);
            expect(preservedScim?.tokenHash).toBe(originalScim?.tokenHash);
            expect(preservedScim?.enabled).toBe(true);

            // 3. SCIM reconcile returns 500 on a membership write error without demoting an existing owner to editor.
            const scimHeaders = {
              authorization: `Bearer ${scimToken}`,
              "content-type": "application/scim+json",
            };
            const createScimUserRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/scim/v2/Users`, {
                  body: JSON.stringify({
                    active: true,
                    displayName: "Promoted Owner",
                    emails: [{ primary: true, value: "promoted@readerr.example" }],
                    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
                    userName: "promoted@readerr.example",
                  }),
                  headers: scimHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(createScimUserRes.status).toBe(201);
            const scimUser = yield* decodeJson(createScimUserRes, ScimUserResourceSchema);

            const createdMember = (yield* store.listWorkspaceMembers(workspaceId)).find(
              (member) => member.email === "promoted@readerr.example",
            );
            expect(createdMember).toBeDefined();
            const promotedUserId = createdMember?.userId ?? "";
            yield* store.upsertMembership({
              email: "promoted@readerr.example",
              mfaEnabled: true,
              name: "Promoted Owner",
              role: "owner",
              userId: promotedUserId,
              workspaceId,
            });

            flags.failSaveMemberProfile = true;
            const failedPatchRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/scim/v2/Users/${scimUser.id}`, {
                  body: JSON.stringify({
                    Operations: [{ op: "replace", path: "displayName", value: "Updated Name" }],
                    schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
                  }),
                  headers: scimHeaders,
                  method: "PATCH",
                }),
              ),
            );
            expect(failedPatchRes.status).toBe(500);

            flags.failSaveMemberProfile = false;
            const membershipAfter = yield* store.getMembership(workspaceId, promotedUserId);
            expect(membershipAfter?.role).toBe("owner");
            expect(membershipAfter?.mfaEnabled).toBe(true);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "captures user_signed_up via databaseHooks once per real user (ignoring synthetic duplicate sign-ups and including OAuth sign-ups)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // nodeEnv: "production" enables requireEmailVerification so duplicate sign-ups return a synthetic user.
          const { handler, sharedLayer } = yield* buildHarness({ nodeEnv: "production" });

          yield* Effect.gen(function* () {
            const posthog = yield* PostHogService;
            const betterAuth = yield* PealBetterAuth;
            const signUpPayload = JSON.stringify({
              email: "signup-user@peal.example",
              name: "Signup User",
              password: "SyntheticPassword123!",
            });

            // 1. First email sign-up creates a real user and emits one user_signed_up with session correlation.
            const firstRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/sign-up/email`, {
                  body: signUpPayload,
                  headers: {
                    "content-type": "application/json",
                    origin: APP_URL,
                    "x-posthog-session-id": "ph_sess_real_signup_1",
                  },
                  method: "POST",
                }),
              ),
            );
            expect(firstRes.status).toBe(200);
            const firstSignUp = yield* decodeJson(firstRes, SignUpResponseSchema);
            const firstUser = firstSignUp.user;

            const eventsAfterFirst = (yield* posthog.getCapturedEvents).filter(
              (ev) => ev.event === "user_signed_up",
            );
            expect(eventsAfterFirst).toHaveLength(1);
            expect(eventsAfterFirst[0]?.distinctId).toBe(firstUser.id);
            expect(eventsAfterFirst[0]?.posthogSessionId).toBe("ph_sess_real_signup_1");

            // 2. Duplicate email sign-up returns a 200 synthetic user with a random ID,
            //    and MUST NOT emit another user_signed_up event.
            const dupRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/sign-up/email`, {
                  body: signUpPayload,
                  headers: {
                    "content-type": "application/json",
                    origin: APP_URL,
                    "x-posthog-session-id": "ph_sess_dup_signup_2",
                  },
                  method: "POST",
                }),
              ),
            );
            expect(dupRes.status).toBe(200);
            const dupSignUp = yield* decodeJson(dupRes, SignUpResponseSchema);
            const dupUser = dupSignUp.user;
            expect(dupUser.id).not.toBe(firstUser.id);

            const eventsAfterDup = (yield* posthog.getCapturedEvents).filter(
              (ev) => ev.event === "user_signed_up",
            );
            expect(eventsAfterDup).toHaveLength(1);
            expect(eventsAfterDup[0]?.distinctId).toBe(firstUser.id);

            // 3. Social/OAuth user creation via Better Auth internalAdapter.createOAuthUser emits user_signed_up.
            const context = yield* Effect.promise(() => betterAuth.auth.$context);
            const createdOAuth = yield* Effect.promise(() =>
              context.internalAdapter.createOAuthUser(
                {
                  email: "social-user@peal.example",
                  emailVerified: true,
                  name: "Social User",
                },
                {
                  accountId: "google_sub_12345",
                  providerId: "google",
                },
              ),
            );
            expect(Option.fromNullishOr(createdOAuth.user.id)).toEqual(
              Option.some(createdOAuth.user.id),
            );

            const eventsAfterOAuth = (yield* posthog.getCapturedEvents).filter(
              (ev) => ev.event === "user_signed_up",
            );
            expect(eventsAfterOAuth).toHaveLength(2);
            expect(eventsAfterOAuth[1]?.distinctId).toBe(createdOAuth.user.id);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.effect(
    "never sets the non-essential better-auth.last_used_login_method cookie on sign-up or sign-in",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { handler, sharedLayer } = yield* buildHarness();

          yield* Effect.gen(function* () {
            const payload = JSON.stringify({
              email: "cookie-check@peal.example",
              name: "Cookie Check",
              password: "SyntheticPassword123!",
            });

            const signUpRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/sign-up/email`, {
                  body: payload,
                  headers: {
                    "content-type": "application/json",
                    origin: APP_URL,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(signUpRes.status).toBe(200);
            const signUpCookies = signUpRes.headers.getSetCookie();
            expect(signUpCookies.some((cookie) => cookie.includes("last_used_login_method"))).toBe(
              false,
            );

            const signInRes = yield* Effect.promise(() =>
              handler(
                new Request(`${API_URL}/api/auth/sign-in/email`, {
                  body: JSON.stringify({
                    email: "cookie-check@peal.example",
                    password: "SyntheticPassword123!",
                  }),
                  headers: {
                    "content-type": "application/json",
                    origin: APP_URL,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(signInRes.status).toBe(200);
            const signInCookies = signInRes.headers.getSetCookie();
            expect(signInCookies.length).toBeGreaterThan(0);
            expect(signInCookies.some((cookie) => cookie.includes("last_used_login_method"))).toBe(
              false,
            );
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );
});

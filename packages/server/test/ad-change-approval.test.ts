import { describe, expect, test } from "bun:test";
import {
  ConnectAdAccount,
  maxListedAdProposals,
  PealApi,
  SignInCheckUnavailable,
} from "@peal/domain";
import { AdAccountId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { ApiScope } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreError, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { syncIdleAdAccount, waitForCurrentBudget } from "./support/adBudget.ts";
import { breakableStore } from "./support/breakable-store.ts";

const API = "https://api.peal.example";
const OWNER = "sess_owner_approval";
const OTHER_OWNER = "sess_owner_elsewhere";
const PROPOSE_ONLY = "peal_sk_propose_only";
const ORGANIC_ONLY = "peal_sk_organic_only";
const ADS_READER = "peal_sk_ads_reader";
const workspaceId = WorkspaceId.make("ws_approval");
const ownerId = UserId.make("usr_owner_approval");

const SheetEnvelope = Schema.Struct({
  data: Schema.Struct({
    currency: Schema.String,
    currentDailyBudgetMinorUnits: Schema.NullOr(Schema.Finite),
    currentValue: Schema.String,
    failureReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    id: Schema.String,
    lastRollbackError: Schema.optionalKey(Schema.NullOr(Schema.String)),
    proposedBy: Schema.String,
    proposedByCredentialId: Schema.NullOr(Schema.String),
    proposedByKind: Schema.String,
    proposedDailyBudgetMinorUnits: Schema.NullOr(Schema.Finite),
    proposedValue: Schema.String,
    status: Schema.String,
    targetRef: Schema.String,
  }),
});

type PealClient = (typeof PealApi.Client)["Service"];

/** Loses every read once the domain committed a rejection or a rollback, while `armed` is set. */
const makeReadBackOutage = () => {
  const state = { active: false, armed: false };
  const breakReads = Effect.sync(() => {
    state.active = state.armed;
  });
  const wrapPeal = (inner: PealClient): PealClient => ({
    ...inner,
    RejectAdChange: (...args: Parameters<PealClient["RejectAdChange"]>) =>
      inner.RejectAdChange(...args).pipe(Effect.tap(breakReads)),
    RollbackAdChange: (...args: Parameters<PealClient["RollbackAdChange"]>) =>
      inner.RollbackAdChange(...args).pipe(Effect.tap(breakReads)),
    WorkspaceAds: {
      ...inner.WorkspaceAds,
      get: (...args: Parameters<PealClient["WorkspaceAds"]["get"]>) =>
        state.active
          ? Effect.fail(new SignInCheckUnavailable({ reason: "SqlError: SELECT secret" }))
          : inner.WorkspaceAds.get(...args),
    },
  });

  return { state, wrapPeal };
};

const makeHarness = () =>
  Effect.gen(function* () {
    const readBackOutage = makeReadBackOutage();
    const brokenStoreMethods = new Set<string>();
    const auth = yield* AuthService;
    const workingStore = yield* PlatformStore;
    const platformStore = breakableStore(
      workingStore,
      (method) => readBackOutage.state.active || brokenStoreMethods.has(method),
      Effect.fail(new PlatformStoreError({ reason: "SqlError: SELECT secret" })),
    );
    const opStore = yield* OperationalStore;
    const mailer = yield* Mailer;

    const keys: ReadonlyArray<readonly [string, string, readonly ApiScope[]]> = [
      ["key_propose", PROPOSE_ONLY, ["ads:propose"]],
      ["key_organic", ORGANIC_ONLY, ["workspace:read"]],
      ["key_ads_reader", ADS_READER, ["workspace:read", "ads:read"]],
    ];
    for (const [apiKeyId, secret, scopes] of keys) {
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make(apiKeyId),
        revoked: false,
        role: "editor",
        scopes,
        secret,
        userId: ownerId,
        workspaceId,
      });
    }
    yield* opStore.upsertMembership({
      email: "owner@peal.example",
      mfaEnabled: true,
      name: "Owner",
      role: "owner",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerSession({
      email: "owner@peal.example",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: OWNER,
      userId: ownerId,
      workspaceId,
    });

    yield* opStore.upsertMembership({
      email: "other@peal.example",
      mfaEnabled: true,
      name: "Other owner",
      role: "owner",
      userId: UserId.make("usr_owner_elsewhere"),
      workspaceId: WorkspaceId.make("ws_elsewhere"),
    });
    yield* auth.registerSession({
      email: "other@peal.example",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: OTHER_OWNER,
      userId: UserId.make("usr_owner_elsewhere"),
      workspaceId: WorkspaceId.make("ws_elsewhere"),
    });

    const executor = makeAdExecutorMemory({
      currentDailyBudgetCents: 10_000,
      unansweredValue: "unanswered",
    });
    const runtime = makePealRuntimeInMemory();
    const infra = Layer.mergeAll(
      Layer.succeed(AuthService, auth),
      Layer.succeed(PlatformStore, platformStore),
      Layer.succeed(OperationalStore, opStore),
      Layer.succeed(Mailer, mailer),
      PostHogServiceMemory,
      ServerConfigTest({ apiUrl: API, appUrl: "https://app.peal.example" }),
    );
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      makePaymentProviderMemory().layer,
      makePublishDispatcherMemory().layer,
      executor.layer,
    ).pipe(Layer.provide(infra));
    const services = Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals)));
    const routes = PealServerRoutes.pipe(
      Layer.provide(
        Layer.effect(PealApi.Client, Effect.map(PealApi.Client, readBackOutage.wrapPeal)).pipe(
          Layer.provideMerge(services),
        ),
      ),
    );
    const { dispose, handler } = HttpRouter.toWebHandler(routes);

    const call = (
      path: string,
      {
        body,
        headers = {},
        method = "POST",
        token,
      }: {
        readonly body?: Schema.Json;
        readonly headers?: Readonly<Record<string, string>>;
        readonly method?: string;
        readonly token: string;
      },
    ) =>
      handler(
        new Request(`${API}${path}`, {
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            ...headers,
          },
          method,
        }),
      );

    return {
      brokenStoreMethods,
      call,
      dispose,
      executor,
      handler,
      mailer,
      platformStore,
      readBackOutage: readBackOutage.state,
      services,
    };
  }).pipe(
    Effect.provide([
      AuthServiceMemory,
      PlatformStoreMemory,
      OperationalStoreMemory,
      MailerMemory,
      ServerConfigTest({}),
    ]),
  );

type Harness = Effect.Success<ReturnType<typeof makeHarness>>;

const withHarness = async (
  run: (harness: Harness) => Promise<void>,
  options?: { readonly unread?: true },
): Promise<void> => {
  const harness = await Effect.runPromise(makeHarness());
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId: AdAccountId.make("ad_approval"),
            currency: "EUR",
            defaultAttributionWindow: "7d_click",
            displayName: "Synthetic Ads",
            externalAccountId: "act_approval",
            network: "meta",
            vaultRef: "vault:ad_approval",
            workspaceId,
          }),
          { headers: yield* auth.internalSystemHeaders("ad-change-approval-test") },
        );
      }).pipe(Effect.provide(harness.services)),
    );
    if (options?.unread !== true) {
      await Effect.runPromise(
        syncIdleAdAccount(workspaceId, AdAccountId.make("ad_approval")).pipe(
          Effect.provide(harness.services),
        ),
      );
    }
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const view = await harness.call(`/v1/WorkspaceAds/${workspaceId}`, {
        method: "GET",
        token: OWNER,
      });
      if ((await view.text()).includes("ad_approval")) {
        break;
      }
      await Bun.sleep(10);
    }
    await run(harness);
  } finally {
    await harness.dispose();
  }
};

const configure = (harness: Harness, extra: Readonly<Record<string, Schema.Json>> = {}) =>
  harness.call("/v1/ads/accounts/ad_approval", {
    body: {
      currency: "EUR",
      dailyBudgetCapMinorUnits: 100_000,
      enableWrites: true,
      monthlySpendCeilingMinorUnits: 10_000_000,
      ...extra,
    },
    method: "PATCH",
    token: OWNER,
  });

const proposeSheet = (
  harness: Harness,
  extra: Readonly<Record<string, Schema.Json>> = {},
  headers: Readonly<Record<string, string>> = {},
) =>
  harness.call("/v1/ads/change-sheets", {
    body: {
      adAccountId: "ad_approval",
      currency: "EUR",
      currentValue: "€5/day",
      field: "daily_budget",
      kind: "updateBudget",
      network: "meta",
      proposedDailyBudgetMinorUnits: 14_000,
      proposedValue: "€6/day",
      rationale: "Synthetic rationale",
      targetRef: "camp_approval",
      ...extra,
    },
    headers,
    method: "POST",
    token: PROPOSE_ONLY,
  });

const frenchBoost = {
  campaignName: "Launch post",
  dsaBeneficiary: "Northwind",
  dsaPayor: "Northwind",
  durationDays: 7,
  endTimeIso: "2027-01-12T09:00:00.000Z",
  platform: "facebook",
  platformAccountId: "111",
  platformPostId: "222",
  startTimeIso: "2027-01-05T09:00:00.000Z",
  targeting: { ageMax: 65, ageMin: 18, countries: ["FR"] },
};

/** What everyone reads about `frenchBoost`, whatever its proposer wrote. */
const shownBoost = "Launch post (FR; ages 18-65; 7 days; for Northwind; paid by Northwind)";

const proposeBoost = (harness: Harness, boostSpec: Schema.JsonObject) =>
  proposeSheet(harness, { boostSpec, kind: "boostOrganicPost", targetRef: "111_222" });

const readSheet = async (response: Response) =>
  Schema.decodeUnknownSync(SheetEnvelope)(await response.json()).data;

const sheetUrl = (id: string) => `${API}/v1/ads/change-sheets/${id}`;

/** The same change through the domain route that MCP, the CLI, and `/rpc` share. */
const proposeThroughDomain = (harness: Harness, proposalId: string, dailyBudget: number) =>
  harness.call("/v1/ProposeAdChange", {
    body: {
      input: {
        adAccountId: "ad_approval",
        campaignId: null,
        currentValue: "€5/day",
        estimatedDailySpendDeltaCents: 1,
        field: "daily_budget",
        kind: "updateBudget",
        linkedPostId: null,
        network: "meta",
        proposalId,
        proposedDailyBudgetCents: dailyBudget,
        proposedValue: "€6/day",
        rationale: "Synthetic rationale",
        targetRef: "camp_approval",
        workspaceId,
      },
    },
    token: PROPOSE_ONLY,
  });

describe("ad change approval over HTTP", () => {
  test("a Change Sheet reports the budget that runs, the live one, and the credential behind it", () =>
    withHarness(async (harness) => {
      await configure(harness);
      const proposed = await proposeSheet(harness);
      expect(proposed.status).toBe(200);
      const created = await readSheet(proposed);
      expect(created.proposedValue).toBe("140.00 EUR/day");
      expect(created.proposedDailyBudgetMinorUnits).toBe(14_000);

      expect(
        await waitForCurrentBudget(harness.handler, {
          changeSheetUrl: sheetUrl(created.id),
          token: OWNER,
        }),
      ).toBe(10_000);
      const sheet = await readSheet(
        await harness.call(`/v1/ads/change-sheets/${created.id}`, { method: "GET", token: OWNER }),
      );
      expect(sheet).toMatchObject({
        currency: "EUR",
        currentValue: "100.00 EUR/day",
        proposedBy: ownerId,
        proposedByCredentialId: "key_propose",
        proposedByKind: "agent",
        proposedDailyBudgetMinorUnits: 14_000,
        proposedValue: "140.00 EUR/day",
        targetRef: "camp_approval",
      });
    }));

  test("an approval for another amount is refused and changes nothing", () =>
    withHarness(async (harness) => {
      await configure(harness);
      const { id } = await readSheet(await proposeSheet(harness));
      await waitForCurrentBudget(harness.handler, { changeSheetUrl: sheetUrl(id), token: OWNER });
      const approve = (expectedDailyBudgetMinorUnits: number) =>
        harness.call(`/v1/ads/change-sheets/${id}/approve`, {
          body: {
            expectedDailyBudgetMinorUnits,
          },
          token: OWNER,
        });

      expect((await approve(600)).status).toBe(409);
      expect(await Effect.runPromise(harness.executor.getExecutions())).toEqual([]);
      expect((await approve(14_000)).status).toBe(200);
    }));

  test("a change that adds spend waits for the first sync of the ad account", () =>
    withHarness(
      async (harness) => {
        await configure(harness);
        const { id } = await readSheet(await proposeSheet(harness));
        await waitForCurrentBudget(harness.handler, { changeSheetUrl: sheetUrl(id), token: OWNER });
        const refused = await harness.call(`/v1/ads/change-sheets/${id}/approve`, {
          body: {
            expectedDailyBudgetMinorUnits: 14_000,
          },
          token: OWNER,
        });

        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({
          error: { code: "CONFLICT", retryable: true },
        });
        expect(await Effect.runPromise(harness.executor.getExecutions())).toEqual([]);
      },
      { unread: true },
    ));

  test("the 24-hour limit holds on the domain route too, with the owner's own percentage", () =>
    withHarness(async (harness) => {
      expect((await configure(harness, { max24hBudgetDeltaPct: 10 })).status).toBe(200);
      const approve = async (proposalId: string, dailyBudget: number) => {
        expect((await proposeThroughDomain(harness, proposalId, dailyBudget)).status).toBe(200);
        await waitForCurrentBudget(harness.handler, {
          changeSheetUrl: sheetUrl(proposalId),
          token: OWNER,
        });
        const response = await harness.call("/v1/ApproveAdChange", {
          body: {
            input: {
              adAccountId: "ad_approval",
              expectedDailyBudgetCents: dailyBudget,
              proposalId,
              workspaceId,
            },
          },
          token: OWNER,
        });

        return { body: await response.text(), status: response.status };
      };

      const over = await approve("prop_over", 11_100);
      expect(over.status).toBeGreaterThanOrEqual(400);
      expect(over.body).toContain("AdBudgetChangeLimitExceeded");
      expect((await approve("prop_within", 11_000)).status).toBe(200);
    }));

  test("limits saved before the ad account enforced them survive a change to the caps alone", () =>
    withHarness(async (harness) => {
      const saved = { learningPhaseWarnDeltaPct: 15, max24hBudgetDeltaPct: 10 };
      await Effect.runPromise(
        harness.platformStore.upsertAdAccountSafety(workspaceId, {
          ...saved,
          adAccountId: "ad_approval",
          currency: "EUR",
          dailyBudgetCapMinorUnits: 5000,
          enableWrites: true,
          maxCampaignsCreatedPer24h: 3,
          monthlySpendCeilingMinorUnits: 50_000,
          status: "writesApproved",
        }),
      );

      const configured = await configure(harness, { maxCampaignsCreatedPer24h: 4 });
      expect(await configured.json()).toMatchObject({
        data: { ...saved, maxCampaignsCreatedPer24h: 4 },
      });
      // The ad account enforces them from now on, without waiting for a metrics sync.
      await proposeThroughDomain(harness, "prop_over", 11_100);
      await waitForCurrentBudget(harness.handler, {
        changeSheetUrl: sheetUrl("prop_over"),
        token: OWNER,
      });
      const approval = await harness.call("/v1/ads/change-sheets/prop_over/approve", {
        body: {
          expectedDailyBudgetMinorUnits: 11_100,
        },
        token: OWNER,
      });
      expect(approval.status).toBeGreaterThanOrEqual(400);
      expect(await Effect.runPromise(harness.executor.getExecutions())).toEqual([]);
    }));

  test("the owner email names the real amount, the target, and who asked", () =>
    withHarness(async (harness) => {
      await proposeThroughDomain(harness, "prop_email", 14_000);
      const sent = await Effect.runPromise(harness.mailer.getSentEmails);
      const approvals = sent.filter((mail) => mail.email.kind === "adChangePendingApproval");

      expect(approvals.map((mail) => mail.to)).toEqual(["owner@peal.example"]);
      expect(approvals[0]?.email).toMatchObject({
        changeKind: "updateBudget",
        dailyBudget: "140.00 EUR",
        proposedBy: "An agent or app using API key key_propose",
        targetRef: "camp_approval",
      });
      expect(JSON.stringify(approvals[0]?.email)).not.toContain("€6/day");
    }));

  test("a boost shows its audience, and needs a payer in the EU", () =>
    withHarness(async (harness) => {
      const { dsaPayor: _, ...unpaid } = frenchBoost;
      const unnamed = await proposeBoost(harness, unpaid);
      expect(unnamed.status).toBe(400);
      const { id, proposedValue } = await readSheet(await proposeBoost(harness, frenchBoost));
      expect(proposedValue).toBe(shownBoost);
      const read = await harness.call(`/v1/ads/change-sheets/${id}`, {
        method: "GET",
        token: OWNER,
      });
      expect((await readSheet(read)).proposedValue).toBe(shownBoost);
      const sent = await Effect.runPromise(harness.mailer.getSentEmails);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.email).toMatchObject({
        kind: "adChangePendingApproval",
        writtenValue: shownBoost,
      });

      const mismatched = await proposeSheet(harness, {
        boostSpec: frenchBoost,
        kind: "boostOrganicPost",
        targetRef: "999_888",
      });
      expect(mismatched.status).toBe(400);

      const withoutSpec = await readSheet(
        await proposeSheet(harness, {
          kind: "boostOrganicPost",
          proposedValue: "France-only test",
          targetRef: "111_222",
        }),
      );
      expect(withoutSpec.proposedValue).toBe("France-only test (US; ages 18-65; until paused)");
      const withoutSpecRead = await readSheet(
        await harness.call(`/v1/ads/change-sheets/${withoutSpec.id}`, {
          method: "GET",
          token: OWNER,
        }),
      );
      expect(withoutSpecRead.proposedValue).toBe("France-only test (US; ages 18-65; until paused)");
    }));

  test("only an owner in person settles an unknown outcome, and everyone reads why", () =>
    withHarness(async (harness) => {
      await configure(harness);
      const { id } = await readSheet(await proposeSheet(harness, { proposedValue: "unanswered" }));
      await waitForCurrentBudget(harness.handler, { changeSheetUrl: sheetUrl(id), token: OWNER });
      await harness.call(`/v1/ads/change-sheets/${id}/approve`, {
        body: { expectedDailyBudgetMinorUnits: 14_000 },
        token: OWNER,
      });
      const waitFor = async (status: string) => {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const sheet = await readSheet(
            await harness.call(`/v1/ads/change-sheets/${id}`, { method: "GET", token: OWNER }),
          );
          if (sheet.status === status) {
            return sheet;
          }
          await Bun.sleep(10);
        }

        return null;
      };
      const resolve = (token: string) =>
        harness.call("/v1/ResolveAdChangeOutcome", {
          body: { input: { outcome: "notApplied", proposalId: id, workspaceId } },
          token,
        });

      expect(await waitFor("outcomeUnknown")).toMatchObject({
        failureReason: "The ad network did not answer.",
        lastRollbackError: null,
      });
      expect((await resolve(PROPOSE_ONLY)).status).toBe(403);
      expect((await resolve(OWNER)).status).toBe(200);
      expect(await waitFor("failed")).not.toBeNull();
    }));

  test("a rollback is refused once writes are off", () =>
    withHarness(async (harness) => {
      await configure(harness);
      const { id } = await readSheet(await proposeSheet(harness));
      await waitForCurrentBudget(harness.handler, { changeSheetUrl: sheetUrl(id), token: OWNER });
      await harness.call(`/v1/ads/change-sheets/${id}/approve`, {
        body: {
          expectedDailyBudgetMinorUnits: 14_000,
        },
        token: OWNER,
      });
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const { status } = await readSheet(
          await harness.call(`/v1/ads/change-sheets/${id}`, { method: "GET", token: OWNER }),
        );
        if (status === "verified") {
          break;
        }
        await Bun.sleep(10);
      }
      await configure(harness, { enableWrites: false });

      const rollback = await harness.call(`/v1/ads/change-sheets/${id}/rollback`, { token: OWNER });
      expect(rollback.status).toBe(403);
    }));
});

/** An owner's answer in the app, which goes to the domain and not through the REST route. */
const rejectInApp = (harness: Harness, proposalId: string) =>
  harness.call("/v1/RejectAdChange", {
    body: {
      input: { proposalId, reason: "Synthetic reason", workspaceId },
    },
    token: OWNER,
  });

/** Proposes and rejects as many changes as the list holds, so that every one before leaves it. */
const fillTheList = async (harness: Harness) => {
  for (let index = 0; index <= maxListedAdProposals; index += 1) {
    const proposalId = `prop_newer_${String(index)}`;
    expect((await proposeThroughDomain(harness, proposalId, 12_000)).status).toBe(200);
    expect((await rejectInApp(harness, proposalId)).status).toBe(200);
  }
};

const getSheet = async (harness: Harness, id: string) =>
  readSheet(await harness.call(`/v1/ads/change-sheets/${id}`, { method: "GET", token: OWNER }));

const listedInApp = async (harness: Harness) => {
  const view = await harness.call(`/v1/WorkspaceAds/${workspaceId}`, {
    method: "GET",
    token: OWNER,
  });

  return view.text();
};

const waitForStatus = async (
  harness: Harness,
  { id, status }: { readonly id: string; readonly status: string },
) => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if ((await getSheet(harness, id)).status === status) {
      return;
    }
    await Bun.sleep(10);
  }

  throw new Error(`The Change Sheet never became ${status}`);
};

describe("an ad change that left the list of the workspace", () => {
  test(
    "still reads as it ended, and a verified one can be rolled back",
    () =>
      withHarness(async (harness) => {
        await configure(harness);
        const { id: rejected } = await readSheet(await proposeSheet(harness));
        const { id: verified } = await readSheet(await proposeSheet(harness));
        const { id: boosted } = await readSheet(await proposeBoost(harness, frenchBoost));
        expect((await proposeThroughDomain(harness, "prop_app", 13_000)).status).toBe(200);
        expect((await proposeThroughDomain(harness, "prop_ran", 14_000)).status).toBe(200);
        for (const id of [rejected, verified, "prop_app", "prop_ran"]) {
          await waitForCurrentBudget(harness.handler, {
            changeSheetUrl: sheetUrl(id),
            token: OWNER,
          });
        }
        expect((await rejectInApp(harness, rejected)).status).toBe(200);
        expect((await rejectInApp(harness, "prop_app")).status).toBe(200);
        expect((await rejectInApp(harness, boosted)).status).toBe(200);
        for (const proposalId of [verified, "prop_ran"]) {
          const approval = await harness.call("/v1/ApproveAdChange", {
            body: {
              input: {
                adAccountId: "ad_approval",
                expectedDailyBudgetCents: 14_000,
                proposalId,
                workspaceId,
              },
            },
            token: OWNER,
          });
          expect(approval.status).toBe(200);
          await waitForStatus(harness, { id: proposalId, status: "verified" });
        }

        const ids = [rejected, verified, "prop_app", "prop_ran", boosted];
        const whileListed = await Promise.all(ids.map((id) => getSheet(harness, id)));
        await fillTheList(harness);
        const list = await listedInApp(harness);
        for (const id of ids) {
          expect(list).not.toContain(id);
        }

        expect(await Promise.all(ids.map((id) => getSheet(harness, id)))).toEqual(whileListed);
        expect(whileListed.map(({ status }) => status)).toEqual([
          "rejected",
          "verified",
          "rejected",
          "verified",
          "rejected",
        ]);
        expect(whileListed.at(-1)?.proposedValue).toBe(shownBoost);

        // Answered already: it is found, and says so.
        const approval = await harness.call("/v1/ads/change-sheets/prop_app/approve", {
          body: {
            expectedDailyBudgetMinorUnits: 13_000,
          },
          token: OWNER,
        });
        expect(approval.status).toBe(409);
        const rollback = await harness.call("/v1/ads/change-sheets/prop_ran/rollback", {
          token: OWNER,
        });
        expect(rollback.status).toBe(200);
        await waitForStatus(harness, { id: "prop_ran", status: "rolledBack" });
      }),
    60_000,
  );

  test("is not found from another workspace", () =>
    withHarness(async (harness) => {
      await proposeThroughDomain(harness, "prop_theirs", 12_000);
      const other = await harness.call("/v1/ads/change-sheets/prop_theirs", {
        method: "GET",
        token: OTHER_OWNER,
      });
      expect(other.status).toBe(404);
    }));
});

describe("paid results need ads:read", () => {
  test("a key without it reads post results only", () =>
    withHarness(async (harness) => {
      const read = async (view: string, token: string) =>
        (await harness.call(`/v1/${view}/${workspaceId}`, { method: "GET", token })).status;

      expect(await read("WorkspaceAnalytics", ORGANIC_ONLY)).toBe(403);
      expect(await read("WorkspaceAnalytics", ADS_READER)).not.toBe(403);
      expect(await read("WorkspaceOrganicAnalytics", ORGANIC_ONLY)).not.toBe(403);
    }));
});

describe("a proposed change whose stored copy can't be saved", () => {
  test("is answered as proposed, so that nobody proposes it twice, and can still be answered", () =>
    withHarness(async (harness) => {
      await configure(harness);
      harness.brokenStoreMethods.add("createAdChangeSheet");
      const key = { "idempotency-key": "synthetic-proposal" };

      const proposed = await proposeSheet(harness, {}, key);
      expect(proposed.status).toBe(200);
      const { id, status } = await readSheet(proposed);
      expect(status).toBe("pendingApproval");
      const again = await proposeSheet(harness, {}, key);
      expect(again.status).toBe(200);
      expect((await readSheet(again)).id).toBe(id);

      // The domain holds one proposal, and it is the one that was answered.
      expect(
        await waitForCurrentBudget(harness.handler, { changeSheetUrl: sheetUrl(id), token: OWNER }),
      ).toBe(10_000);
      const listed = new Set((await listedInApp(harness)).match(/acs_prop_[0-9a-f]+/gu));
      expect([...listed]).toEqual([id]);
      expect(await getSheet(harness, id)).toMatchObject({
        proposedBy: ownerId,
        proposedByCredentialId: "key_propose",
        proposedDailyBudgetMinorUnits: 14_000,
        status: "pendingApproval",
      });

      const approval = await harness.call(`/v1/ads/change-sheets/${id}/approve`, {
        body: {
          expectedDailyBudgetMinorUnits: 14_000,
        },
        token: OWNER,
      });
      expect(approval.status).toBe(200);
      await waitForStatus(harness, { id, status: "verified" });
      const rollback = await harness.call(`/v1/ads/change-sheets/${id}/rollback`, { token: OWNER });
      expect(rollback.status).toBe(200);
      await waitForStatus(harness, { id, status: "rolledBack" });
    }));

  test("can still be rejected", () =>
    withHarness(async (harness) => {
      harness.brokenStoreMethods.add("createAdChangeSheet");
      const { id } = await readSheet(await proposeSheet(harness));

      const rejection = await harness.call(`/v1/ads/change-sheets/${id}/reject`, {
        body: {},
        token: OWNER,
      });
      expect(rejection.status).toBe(200);
      expect((await getSheet(harness, id)).status).toBe("rejected");
    }));
});

describe("an answered change that can't be read back", () => {
  const answerDuringOutage = async (
    harness: Harness,
    id: string,
    answer: "reject" | "rollback",
  ) => {
    const send = () =>
      harness.call(`/v1/ads/change-sheets/${id}/${answer}`, { body: {}, token: OWNER });
    harness.readBackOutage.armed = true;
    const unread = await send();
    harness.readBackOutage.armed = false;
    harness.readBackOutage.active = false;

    return { send, status: unread.status, text: await unread.text() };
  };

  test("isn't answered as missing after a rejection, and sending it again changes nothing", () =>
    withHarness(async (harness) => {
      await proposeThroughDomain(harness, "prop_reject_unread", 12_000);
      const { send, status, text } = await answerDuringOutage(
        harness,
        "prop_reject_unread",
        "reject",
      );
      expect(status).toBe(503);
      expect(text).toContain("was rejected");
      expect(text).toContain('"retryable":true');
      expect(text).not.toContain("SELECT");

      await waitForStatus(harness, { id: "prop_reject_unread", status: "rejected" });
      expect((await send()).status).toBe(409);
    }));

  test("isn't answered as missing after a rollback, and sending it again changes nothing", () =>
    withHarness(async (harness) => {
      await configure(harness);
      await proposeThroughDomain(harness, "prop_rollback_unread", 14_000);
      await waitForCurrentBudget(harness.handler, {
        changeSheetUrl: sheetUrl("prop_rollback_unread"),
        token: OWNER,
      });
      await harness.call("/v1/ads/change-sheets/prop_rollback_unread/approve", {
        body: {
          expectedDailyBudgetMinorUnits: 14_000,
        },
        token: OWNER,
      });
      await waitForStatus(harness, { id: "prop_rollback_unread", status: "verified" });

      const { send, status, text } = await answerDuringOutage(
        harness,
        "prop_rollback_unread",
        "rollback",
      );
      expect(status).toBe(503);
      expect(text).toContain("is being rolled back");
      expect(text).not.toContain("SELECT");

      await waitForStatus(harness, { id: "prop_rollback_unread", status: "rolledBack" });
      expect((await send()).status).toBe(409);
    }));
});

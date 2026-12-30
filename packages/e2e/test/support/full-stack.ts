import nodePath from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { App } from "@peal/app";
import { makeAppPersistenceLayer } from "@peal/app/persistence";
import { AppRoute } from "@peal/app/routes";
import { WorkspaceSnapshotQuery } from "@peal/app/workspace-data";
import {
  ConnectAdAccount,
  ConnectSocialAccount,
  PauseSocialAccount,
  PealApi,
  RecordTargetOutcome,
  StartPostPublishing,
  SyncAdAccountMonthSpend,
} from "@peal/domain";
import {
  AdAdapterRegistryLive,
  AuthService,
  AuthServiceLive,
  ErasureCascadeLive,
  Mailer,
  MailerMemory,
  makeAdExecutorMemory,
  makePaymentProviderMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
  MediaStorageMemory,
  OperationalStore,
  OperationalStoreMemory,
  PealBetterAuthLive,
  PealFullServerRoutes,
  PostHogServiceMemory,
  PublicHttpFake,
  ReconnectAlertsLive,
  runWebhookDeliveryOnce,
  ServerConfigTest,
  SessionLive,
  signStripeWebhookPayload,
  SocialAdapterRegistryLive,
  TokenVaultLive,
} from "@peal/server";
import {
  AdAccountId,
  PostId,
  PostTargetId,
  SocialAccountId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import { resetRuntimeConfig } from "../../../app/src/api/PealBackendClient.ts";
import { liveBrowser } from "../../../app/test/live-browser.ts";
import { blueskyIdentityReply } from "../../../server/test/connection-harness.ts";

/**
 * The real web app talking to the real server in one process: no browser, no network, no sample data.
 *
 * The app and the API have different origins, as on Peal Cloud, and each keeps its own cookies, as
 * a browser would. A request sent to the wrong origin therefore arrives signed out.
 */

const APP_ORIGIN = "https://app.peal.example";
const API_ORIGIN = "https://api.peal.example";
const STRIPE_WEBHOOK_SECRET = "whsec_fullstack";
export const PASSWORD = "CorrectHorseBatteryStaple123!";

/** Real milliseconds each request takes, in turn, so answers don't arrive in the order they were sent. */
const RESPONSE_DELAYS = [0, 4, 1, 7, 2] as const;
const SETTLE_DEADLINE_MS = 10_000;

const UserResponse = Schema.fromJsonString(
  Schema.Struct({ user: Schema.Struct({ id: Schema.String }) })
);

const WorkspaceResponse = Schema.fromJsonString(
  Schema.Struct({ slug: Schema.String, workspaceId: Schema.String })
);

const Part = Schema.Struct({ text: Schema.String });

// `null` until the workspace has had a post.
const PostsResponse = Schema.fromJsonString(
  Schema.NullOr(
    Schema.Struct({
      posts: Schema.Record(
        Schema.String,
        Schema.Struct({
          parts: Schema.optionalKey(Schema.Array(Part)),
          previewText: Schema.String,
          status: Schema.String,
          targets: Schema.optionalKey(
            Schema.Array(
              Schema.Struct({
                overrideParts: Schema.optionalKey(Schema.Array(Part)),
                platform: Schema.String,
              })
            )
          ),
        })
      ),
    })
  )
);

const WorkspaceViewResponse = Schema.fromJsonString(
  Schema.Struct({
    invitations: Schema.Record(
      Schema.String,
      Schema.Struct({ email: Schema.String })
    ),
  })
);

const SessionResponse = Schema.fromJsonString(
  Schema.Struct({ authenticated: Schema.Boolean })
);

const StartedSignInResponse = Schema.fromJsonString(
  Schema.Struct({ state: Schema.String })
);

const ViewResponse = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Json)
);

type CookieJar = Map<string, string>;

const storeCookies = (jar: CookieJar, response: Response): void => {
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(";")[0] ?? "";
    const separator = pair.indexOf("=");

    if (separator > 0) {
      jar.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
  }
};

const cookieHeader = (jar: CookieJar): string =>
  [...jar].map(([name, value]) => `${name}=${value}`).join("; ");

interface Person {
  readonly email: string;
  readonly jar: CookieJar;
  readonly userId: string;
}

interface TestWorkspace {
  readonly id: string;
  readonly slug: string;
}

const BLUESKY_ACCOUNT = {
  did: "did:plc:acme",
  handle: "acme.example",
  pds: "https://bsky.social",
};

/** What Stripe answers for a plan that was just bought, and Facebook for two Pages. Every other platform answers `{}`. */
const answerPlatform = (url: string): Schema.Json => {
  const { hostname, pathname } = new URL(url);

  if (pathname === "/xrpc/com.atproto.server.createSession") {
    return {
      accessJwt: "access",
      did: BLUESKY_ACCOUNT.did,
      handle: BLUESKY_ACCOUNT.handle,
      refreshJwt: "refresh",
    };
  }

  if (hostname === "graph.facebook.com") {
    return pathname.endsWith("/me/accounts")
      ? {
          data: [
            { access_token: "page-1", id: "page_1", name: "Acme Paris" },
            { access_token: "page-2", id: "page_2", name: "Acme Lyon" },
          ],
        }
      : { access_token: "user", id: "meta_user", name: "Page Manager" };
  }

  if (hostname !== "api.stripe.com") {
    return {};
  }

  if (pathname.startsWith("/v1/subscriptions/")) {
    return {
      created: Math.floor(Date.now() / 1000),
      id: nodePath.basename(pathname),
      object: "subscription",
      status: "active",
    };
  }

  return pathname.endsWith("/sessions")
    ? { id: "session_1", object: "session", url: "https://stripe.example/pay" }
    : { data: [], has_more: false, object: "list" };
};

/** Where a workspace sends its webhooks. */
export const WEBHOOK_URL = "https://hooks.acme.example/peal";

interface SentWebhook {
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
}

const makeHandler = Effect.gen(function* makeHandler() {
  const webhooks: SentWebhook[] = [];

  const http = PublicHttpFake((request) => {
    const { body, headers, url } = request;

    if (url === WEBHOOK_URL) {
      webhooks.push({
        body:
          body._tag === "Uint8Array" ? new TextDecoder().decode(body.body) : "",
        headers,
      });
    }

    return (
      blueskyIdentityReply(request, [BLUESKY_ACCOUNT]) ?? {
        body: JSON.stringify(answerPlatform(url)),
        status: 200,
      }
    );
  });

  const infra = Layer.mergeAll(
    ServerConfigTest({
      apiUrl: API_ORIGIN,
      appUrl: APP_ORIGIN,
      billingEnabled: true,
      metaAppId: Option.some("meta_fullstack"),
      metaAppSecret: Option.some(Redacted.make("meta_fullstack_secret")),
      s3AccessKeyId: Option.none(),
      s3SecretAccessKey: Option.none(),
      stripeApiKey: Option.some(Redacted.make("sk_test_fullstack")),
      stripeWebhookSecret: Option.some(Redacted.make(STRIPE_WEBHOOK_SECRET)),
    }),
    http,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(http)),
    AdAdapterRegistryLive.pipe(Layer.provide(http))
  );

  const authAndVault = Layer.mergeAll(PealBetterAuthLive, TokenVaultLive).pipe(
    Layer.provideMerge(infra)
  );

  const services = AuthServiceLive.pipe(Layer.provideMerge(authAndVault));

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer
  ).pipe(Layer.provide(services));

  const context = yield* Layer.build(
    Layer.mergeAll(
      services,
      externals,
      makePealRuntimeInMemory().layer.pipe(Layer.provide(externals))
    )
  );

  const { dispose, handler } = HttpRouter.toWebHandler(
    PealFullServerRoutes.pipe(Layer.provide(Layer.succeedContext(context))),
    { disableLogger: true }
  );

  yield* Effect.addFinalizer(() => Effect.promise(dispose));

  return {
    context,
    handler: async (request: Request) => await handler(request),
    webhooks,
  };
});

export const makeFullStack = Effect.gen(function* makeFullStack() {
  const { context, handler, webhooks } = yield* makeHandler;

  /** Calls the API as `person`, outside the app: for seeding, and for reading back what was stored. */
  const api = (
    person: Pick<Person, "jar">,
    method: "GET" | "POST",
    path: string,
    body?: Readonly<Record<string, Schema.Json>>,
    workspaceId?: string
  ) =>
    Effect.promise(async () => {
      const headers = new Headers({
        "content-type": "application/json",
        cookie: cookieHeader(person.jar),
        origin: APP_ORIGIN,
        "x-peal-terms-version": "2026-12-25",
      });

      if (workspaceId !== undefined) {
        headers.set("x-peal-workspace-id", workspaceId);
      }

      const init: RequestInit = { headers, method };

      if (body !== undefined) {
        init.body = JSON.stringify(body);
      }

      const response = await handler(new Request(`${API_ORIGIN}${path}`, init));

      const text = await response.text();

      if (!response.ok) {
        throw new Error(
          `${method} ${path}: ${String(response.status)} ${text}`
        );
      }

      storeCookies(person.jar, response);

      return text;
    });

  const command = (
    person: Person,
    name: string,
    input: Readonly<Record<string, Schema.Json>> & {
      readonly workspaceId: string;
    }
  ) => api(person, "POST", `/v1/${name}`, { input }, input.workspaceId);

  const signUp = (name: string) =>
    Effect.gen(function* signUpPerson() {
      const email = `${name}@peal.example`;
      const jar: CookieJar = new Map();

      const created = yield* api({ jar }, "POST", "/api/auth/sign-up/email", {
        email,
        name,
        password: PASSWORD,
      });

      return {
        email,
        jar,
        userId: Schema.decodeSync(UserResponse)(created).user.id,
      } satisfies Person;
    });

  const createWorkspace = (owner: Person, slug: string) =>
    api(owner, "POST", "/api/workspaces/bootstrap", {
      name: `Workspace ${slug}`,
      slug,
      // Not UTC: a flow that only works at UTC+0 should fail.
      timeZone: "Europe/Paris",
    }).pipe(
      Effect.map((text): TestWorkspace => {
        const workspace = Schema.decodeSync(WorkspaceResponse)(text);

        return { id: workspace.workspaceId, slug: workspace.slug };
      })
    );

  const connect = (
    _owner: Person,
    workspace: TestWorkspace,
    platform: "bluesky" | "linkedin" | "x"
  ) => {
    const accountId = `soc_${platform}_${workspace.slug}`;

    return Effect.gen(function* connectAccount() {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      yield* peal.ConnectSocialAccount(
        new ConnectSocialAccount({
          displayName: `${platform} ${workspace.slug}`,
          externalAccountId: `external:${accountId}`,
          handle: `@${workspace.slug}.${platform}`,
          loginKind: null,
          platform,
          socialAccountId: SocialAccountId.make(accountId),
          tokenExpiresAt: null,
          vaultRef: `vault:${accountId}`,
          workspaceId: WorkspaceId.make(workspace.id),
        }),
        { headers: yield* auth.internalSystemHeaders("fullstack-test") }
      );

      return accountId;
    }).pipe(Effect.provideContext(context));
  };

  /** Signs in at Facebook and comes back. Returns the page of the app the browser is sent to. */
  const returnFromFacebook = (owner: Person, workspace: TestWorkspace) =>
    Effect.gen(function* signInAtFacebook() {
      const started = yield* api(
        owner,
        "POST",
        `/api/oauth/${workspace.id}/social/facebook/start`,
        {},
        workspace.id
      );

      const { state } = Schema.decodeSync(StartedSignInResponse)(started);

      return yield* Effect.promise(async () => {
        const response = await handler(
          new Request(
            `${API_ORIGIN}/api/oauth/social/facebook/callback?code=signed-in&state=${state}`,
            { headers: { cookie: cookieHeader(owner.jar) } }
          )
        );

        storeCookies(owner.jar, response);

        return new URL(response.headers.get("location") ?? "").pathname;
      });
    });

  /** Confirms the address of `editor` from the mail Peal sent, and joins them to the workspace. */
  const joinAsEditor = (
    owner: Person,
    workspace: TestWorkspace,
    editor: Person
  ) =>
    Effect.gen(function* join() {
      const mailer = yield* Mailer;

      const mails = (yield* mailer.getSentEmails).filter(({ to }) =>
        to.includes(editor.email)
      );

      const link = /https?:[^"'\\\s<>]*verify-email[^"'\\\s<>]*/u
        .exec(JSON.stringify(mails))?.[0]
        ?.replaceAll("&amp;", "&");

      if (link === undefined) {
        throw new Error(`No confirmation mail for ${editor.email}`);
      }

      const { pathname, search } = new URL(link);
      // The link only confirms the address for the person already signed in with it.
      yield* Effect.promise(async () => {
        const confirmed = await handler(
          new Request(`${API_ORIGIN}${pathname}${search}`, {
            headers: { cookie: cookieHeader(editor.jar), origin: APP_ORIGIN },
          })
        );

        storeCookies(editor.jar, confirmed);
      });
      yield* api(editor, "POST", "/api/auth/sign-in/email", {
        email: editor.email,
        password: PASSWORD,
      });

      const invitation = {
        email: editor.email,
        invitationId: `inv_${workspace.slug}`,
        workspaceId: workspace.id,
      };

      yield* command(owner, "InviteMember", { ...invitation, role: "editor" });
      yield* command(editor, "AcceptInvitation", {
        ...invitation,
        userId: editor.userId,
      });
    }).pipe(Effect.provideContext(context));

  /** What Peal's publishing worker records once a platform has accepted the post. */
  const markPublished = (input: {
    readonly permalink: string;
    readonly postId: string;
    readonly targetId: string;
    readonly workspace: TestWorkspace;
  }) =>
    Effect.gen(function* publish() {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      const headers = yield* auth.internalSystemHeaders("fullstack-test");

      const ids = {
        postId: PostId.make(input.postId),
        workspaceId: WorkspaceId.make(input.workspace.id),
      };

      yield* peal.StartPostPublishing(new StartPostPublishing(ids), {
        headers,
      });
      yield* peal.RecordTargetOutcome(
        new RecordTargetOutcome({
          ...ids,
          failureReason: null,
          liveVerification: "verifiedPublic",
          permalink: input.permalink,
          platformPostId: "platform-post-1",
          status: "published",
          targetId: PostTargetId.make(input.targetId),
        }),
        { headers }
      );
    }).pipe(Effect.provideContext(context));

  const readPosts = (person: Person, workspace: TestWorkspace) =>
    api(
      person,
      "GET",
      `/v1/WorkspacePosts/${workspace.id}`,
      undefined,
      workspace.id
    ).pipe(
      Effect.map(
        (text) =>
          new Map(
            Object.entries(Schema.decodeSync(PostsResponse)(text)?.posts ?? {})
          )
      )
    );

  const readInvitedEmails = (person: Person, workspace: TestWorkspace) =>
    api(
      person,
      "GET",
      `/v1/WorkspaceMembers/${workspace.id}`,
      undefined,
      workspace.id
    ).pipe(
      Effect.map((text) =>
        Object.values(
          Schema.decodeSync(WorkspaceViewResponse)(text).invitations
        ).map(({ email }) => email)
      )
    );

  /** A whole view of the workspace as the server has it now, for `toMatchObject`. */
  const readView = (
    person: Person,
    workspace: TestWorkspace,
    view: "WorkspaceAds" | "WorkspaceConnections" | "WorkspaceMembers"
  ) =>
    api(
      person,
      "GET",
      `/v1/${view}/${workspace.id}`,
      undefined,
      workspace.id
    ).pipe(Effect.map((text) => Schema.decodeSync(ViewResponse)(text)));

  /** Opens the app at `path` as `person`, for the rest of the scope, once everything has loaded. */
  const openApp = (person: Person, path: string, route: AppRoute) =>
    Effect.gen(function* open() {
      const jars = new Map<string, CookieJar>([
        [API_ORIGIN, person.jar],
        [APP_ORIGIN, new Map()],
      ]);

      const requests: string[] = [];
      let inFlight = 0;
      let outage: RegExp | null = null;

      const send = async (
        input: RequestInfo | URL,
        init?: RequestInit
      ): Promise<Response> => {
        const sent =
          input instanceof Request
            ? new Request(input, init)
            : new Request(new URL(String(input), APP_ORIGIN), init);

        const { origin, pathname } = new URL(sent.url);
        const jar = jars.get(origin);

        if (jar === undefined) {
          throw new TypeError(
            `The app called an unexpected address: ${sent.url}`
          );
        }

        const body = sent.method === "GET" ? undefined : await sent.text();
        const delay = RESPONSE_DELAYS[requests.length % RESPONSE_DELAYS.length];
        requests.push(`${sent.method} ${origin}${pathname}`);
        await pause(delay ?? 0);

        if (outage?.test(`${pathname} ${body ?? ""}`) === true) {
          return new Response("{}", { status: 503 });
        }

        const headers = new Headers(sent.headers);
        headers.set("cookie", cookieHeader(jar));
        headers.set("origin", APP_ORIGIN);
        const forwarded: RequestInit = { headers, method: sent.method };

        if (body !== undefined) {
          forwarded.body = body;
        }

        const response = await handler(new Request(sent.url, forwarded));
        storeCookies(jar, response);

        return response;
      };

      yield* liveBrowser(path);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const original = globalThis.fetch;
          globalThis.fetch = Object.assign(
            async (input: RequestInfo | URL, init?: RequestInit) => {
              inFlight += 1;

              try {
                return await send(input, init);
              } finally {
                inFlight -= 1;
              }
            },
            { preconnect: original.preconnect }
          );
          resetRuntimeConfig();

          return original;
        }),
        (original) =>
          Effect.sync(() => {
            globalThis.fetch = original;
            resetRuntimeConfig();
          })
      );

      const host = yield* TestHost.TestHost;
      const isQuiet = () => inFlight === 0 && host.pending().length === 0;

      /**
       * Waits for the app to go quiet. `TestHost.settle` alone gives up on a slow answer, and a
       * request count alone misses the pause before the app retries, so this waits for both.
       */
      const settle = Effect.gen(function* settleApp() {
        const deadline = performance.now() + SETTLE_DEADLINE_MS;

        do {
          yield* TestHost.settle;

          if (performance.now() > deadline) {
            throw new Error(
              `The app never went quiet. Pending: ${JSON.stringify(host.pending())}. Requests: ${requests.join(", ")}`
            );
          }
        } while (!isQuiet());
      });

      const play = yield* HtmlPlay.make(App, { route });
      yield* settle;

      return {
        play,
        requests,
        /** Answers 503 to every request whose path or body matches, until called with `null`. */
        setOutage: (matching: RegExp | null) => {
          outage = matching;
        },
        settle,
      };
    });

  /** Connects an ad account that may be changed, up to €100 a day. */
  const connectAds = (owner: Person, workspace: TestWorkspace) =>
    Effect.gen(function* connectAdAccount() {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      const sysHeaders = yield* auth.internalSystemHeaders("fullstack-test");
      yield* peal.ConnectAdAccount(
        new ConnectAdAccount({
          adAccountId: AdAccountId.make("ad_acme"),
          currency: "EUR",
          defaultAttributionWindow: "7d_click",
          displayName: "Acme ads",
          externalAccountId: "act_1",
          network: "meta",
          vaultRef: "vault:ad_acme",
          workspaceId: WorkspaceId.make(workspace.id),
        }),
        { headers: sysHeaders }
      );
      yield* command(owner, "ConfigureAdAccountWrites", {
        adAccountId: "ad_acme",
        dailyBudgetCapCents: 10_000,
        enableWrites: true,
        monthlySpendCeilingCents: 1_000_000,
        workspaceId: workspace.id,
      });
      // The metrics worker reads what runs now, and nothing is approved before it has.
      yield* peal.SyncAdAccountMonthSpend(
        new SyncAdAccountMonthSpend({
          adAccountId: AdAccountId.make("ad_acme"),
          currentMonthSpendCents: 0,
          running: { budgets: [], readAtMs: Date.now() },
          workspaceId: WorkspaceId.make(workspace.id),
        }),
        { headers: sysHeaders }
      );
    }).pipe(Effect.provideContext(context));

  /** What the server records once DNS has the workspace's verification record. */
  const verifyDomain = (workspace: TestWorkspace) =>
    Effect.gen(function* recordDomain() {
      const store = yield* OperationalStore;
      const saml = yield* store.getSamlConfig(workspace.id);

      if (saml === null) {
        throw new Error("Single sign-on has to be set up first");
      }

      yield* store.upsertSamlConfig({ ...saml, domainVerified: true });
    }).pipe(Effect.provideContext(context));

  /** Stripe tells the server that the workspace paid for a plan. */
  const buyPlan = (workspace: TestWorkspace) =>
    Effect.gen(function* payPlan() {
      const now = Math.floor(Date.now() / 1000);

      const rawBody = JSON.stringify({
        created: now,
        data: {
          object: {
            customer: "cus_fullstack",
            customer_details: { tax_ids: [] },
            metadata: { planTier: "pro", workspaceId: workspace.id },
            payment_status: "paid",
            status: "complete",
            subscription: "sub_fullstack",
          },
        },
        id: "evt_fullstack",
        type: "checkout.session.completed",
      });

      const signature = yield* signStripeWebhookPayload(rawBody, {
        secret: STRIPE_WEBHOOK_SECRET,
        timestampSeconds: now,
      });

      yield* Effect.promise(async () => {
        const response = await handler(
          new Request(`${API_ORIGIN}/webhooks/stripe`, {
            body: rawBody,
            headers: { "stripe-signature": signature },
            method: "POST",
          })
        );

        if (!response.ok) {
          throw new Error(`Stripe webhook: ${await response.text()}`);
        }
      });
    });

  /**
   * Runs the delivery worker once, and gives what it sent to the workspace's address. It runs apart
   * from the test, whose clock stands still, because an event is sent once its time has come.
   */
  const deliverWebhooks = Effect.promise(async () => {
    await Effect.runPromiseWith(context)(runWebhookDeliveryOnce());

    return webhooks;
  });

  /** What the server does to accounts past the limit of a smaller plan. */
  const pauseAccount = (workspace: TestWorkspace, accountId: string) =>
    Effect.gen(function* pauseOverLimit() {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      yield* peal.PauseSocialAccount(
        new PauseSocialAccount({
          socialAccountId: SocialAccountId.make(accountId),
          workspaceId: WorkspaceId.make(workspace.id),
        }),
        { headers: yield* auth.internalSystemHeaders("fullstack-test") }
      );
    }).pipe(Effect.provideContext(context));

  /** Signs in on a new device with the password, then with a recovery code in place of the app. */
  const signInWithRecoveryCode = (person: Person, code: string) =>
    Effect.gen(function* signIn() {
      const jar: CookieJar = new Map();
      yield* api({ jar }, "POST", "/api/auth/sign-in/email", {
        email: person.email,
        password: PASSWORD,
      });

      // The password alone gives no session.
      const before = yield* api({ jar }, "GET", "/api/session");
      yield* api({ jar }, "POST", "/api/auth/two-factor/verify-backup-code", {
        code,
      });
      const after = yield* api({ jar }, "GET", "/api/session");

      return [before, after].map(
        (session) => Schema.decodeSync(SessionResponse)(session).authenticated
      );
    });

  /** The status an agent gets when it reads the workspace's posts with an API key, and no cookie. */
  const statusWithApiKey = (secret: string, workspace: TestWorkspace) =>
    Effect.promise(async () => {
      const { status } = await handler(
        new Request(`${API_ORIGIN}/v1/WorkspacePosts/${workspace.id}`, {
          headers: {
            authorization: `Bearer ${secret}`,
            "x-peal-workspace-id": workspace.id,
          },
        })
      );

      return status;
    });

  return {
    buyPlan,
    command,
    connect,
    connectAds,
    createWorkspace,
    deliverWebhooks,
    joinAsEditor,
    markPublished,
    openApp,
    pauseAccount,
    readInvitedEmails,
    readPosts,
    readView,
    returnFromFacebook,
    signInWithRecoveryCode,
    signUp,
    statusWithApiKey,
    verifyDomain,
  };
});

export const appLayer = (
  path: string,
  person: Person,
  workspace: TestWorkspace
) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: path }),
    WorkspaceSnapshotQuery.layerLive,
    makeAppPersistenceLayer({
      userId: person.userId,
      workspaceId: workspace.id,
    })
  ).pipe(Layer.provideMerge(TestHost.layer()));

export const firstOf = (locator: Locator.Locator): Locator.Locator =>
  Locator.make(`first(${locator.description})`, (root) =>
    Locator.all(root, locator).slice(0, 1)
  );

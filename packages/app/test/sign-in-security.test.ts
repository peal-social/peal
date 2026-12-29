import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { hydrateLiveWorkspaceDetailed } from "../src/api/DomainRpcClient.ts";
import {
  verifyTwoFactorBackupCodeRemote,
  verifyTwoFactorTotpRemote,
} from "../src/api/PealBackendClient.ts";
import { App } from "../src/App.ts";
import {
  LoadBrowserSessionCommand,
  SubmitEmailAuthCommand,
  VerifyTwoFactorCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const appLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_northstar" }),
  );

type Fetch = (...args: Parameters<typeof fetch>) => Promise<Response>;

/** Runs the rest of the test as if the app were open in a browser at `path`. */
const liveBrowser = (path: string, fakeFetch: Fetch) => {
  const { pathname, search } = new URL(path, "https://app.peal.example");
  const location = {
    href: `https://app.peal.example${path}`,
    origin: "https://app.peal.example",
    pathname,
    protocol: "https:",
    search,
  };
  const sessionStorage = {
    getItem: () => null,
    removeItem: () => undefined,
    setItem: () => undefined,
  };

  return Effect.acquireRelease(
    Effect.sync(() => {
      const realFetch = globalThis.fetch;
      const saved = (["location", "window"] as const).map(
        (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
      );
      globalThis.fetch = Object.assign(fakeFetch, realFetch);
      Object.defineProperty(globalThis, "location", { configurable: true, value: location });
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { localStorage: sessionStorage, location, sessionStorage },
      });

      return { realFetch, saved };
    }),
    ({ realFetch, saved }) =>
      Effect.sync(() => {
        globalThis.fetch = realFetch;
        for (const [key, descriptor] of saved) {
          Object.defineProperty(
            globalThis,
            key,
            descriptor ?? { configurable: true, value: undefined, writable: true },
          );
        }
      }),
  );
};

const RpcRequest = Schema.fromJsonString(
  Schema.Struct({ id: Schema.Union([Schema.Finite, Schema.String]), tag: Schema.String }),
);

const codeRequired = {
  bundle: null,
  error: null,
  ok: true as const,
  redirected: false,
  requiresEmailVerification: false,
  twoFactorRequired: true,
};

const codeRefused = {
  bundle: null,
  error: "Invalid code",
  ok: false as const,
  redirected: false,
};

const TrustBody = Schema.fromJsonString(Schema.Struct({ trustDevice: Schema.Boolean }));

describe("Second factor at sign-in", () => {
  it.effect("trusts the browser only when the person ticks the box", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(App, { route: AppRoute.Login() }).pipe(
        Effect.provide(appLayer("/login")),
      );
      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      const enterPassword = () => {
        scene.type(HtmlLocator.label("Email"), "person@peal.example");
        scene.type(HtmlLocator.label("Password"), "SyntheticPassword!1");
        scene.click(HtmlLocator.role("button", { name: "Sign in with email" }));
        scene.resolve(
          SubmitEmailAuthCommand.make({
            email: "person@peal.example",
            mode: "login",
            name: "",
            password: "SyntheticPassword!1",
          }),
          codeRequired,
        );
      };
      enterPassword();
      const box = HtmlLocator.role("checkbox", { name: "Trust this browser for 30 days" });
      const submit = (trustDevice: boolean) => {
        scene.type(HtmlLocator.label("Authenticator code"), "123456");
        scene.click(HtmlLocator.role("button", { name: "Verify & sign in" }));
        scene.resolve(
          VerifyTwoFactorCommand.make({ code: "123456", trustDevice, useBackupCode: false }),
          codeRefused,
        );
      };

      scene.expect(box).toBeChecked(false);
      submit(false);
      scene.click(box);
      scene.expect(box).toBeChecked(true);
      submit(true);

      // The next sign-in starts unticked again.
      scene.click(HtmlLocator.role("button", { name: "Back to sign in" }));
      enterPassword();
      scene.expect(box).toBeChecked(false);
    }).pipe(Effect.scoped),
  );

  it.live("sends the person's choice with both kinds of code", () =>
    Effect.gen(function* () {
      const sent: boolean[] = [];
      const fakeFetch = async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const text = await new Response(init?.body ?? null).text();
        sent.push(Schema.decodeSync(TrustBody)(text).trustDevice);

        return Response.json({ token: "synthetic" });
      };
      yield* liveBrowser("/login", fakeFetch);
      yield* Effect.promise(async () => {
        await verifyTwoFactorTotpRemote("123456");
        await verifyTwoFactorBackupCodeRemote("PEAL-1234-5678");
        expect(sent).toEqual([false, false]);
        await verifyTwoFactorTotpRemote("123456", { trustDevice: true });
        await verifyTwoFactorBackupCodeRemote("PEAL-1234-5678", { trustDevice: true });
        expect(sent).toEqual([false, false, true, true]);
      });
    }).pipe(Effect.scoped),
  );
});

describe("Coming back to the sign-in page", () => {
  const signedOut = {
    billingEnabled: false,
    oauthProviders: null,
    runtimeConfig: null,
    session: { authenticated: false, user: null, workspaces: [] },
    sessionError: null,
    sessions: [],
    workspaces: [],
  };
  const cases = [
    ["/login?confirm=email", "Enter your password to confirm your email address."],
    ["/?error=TOKEN_EXPIRED", "This confirmation link has expired. Create the account again"],
    ["/?error=INVALID_TOKEN", "This confirmation link isn't valid. Create the account again"],
    ["/login?error=account_not_linked", "If you need a new confirmation link"],
    ["/login?error=email_not_verified", "with the newest link we mailed you."],
    ["/login?error=email_changed_in_directory", "Sign in with your earlier address."],
    ["/login?error=saml_response_too_large", "send fewer groups or attributes"],
    ["/login?error=access_denied", "You didn't allow access"],
    ["/login?error=state_mismatch", "took too long or was interrupted"],
  ] as const;
  for (const [path, message] of cases) {
    it.effect(`explains ${path}`, () =>
      Effect.gen(function* () {
        yield* liveBrowser(path, () => Promise.reject(new Error("offline")));
        const scene = yield* HtmlScene.make(App, {
          route: path.startsWith("/login") ? AppRoute.Login() : AppRoute.Index(),
        }).pipe(Effect.provide(appLayer(path)));
        scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        scene.resolve(LoadBrowserSessionCommand.make({}), signedOut);
        if (!path.startsWith("/login")) {
          // The page to come back to never repeats the error.
          scene.resolve(AppNavigation.Login.replace({ search: {} }), "navigated");
        }
        scene.expect(Locator.text(message, { exact: false })).toExist();
      }).pipe(Effect.scoped),
    );
  }

  const signedIn = {
    billingEnabled: false,
    oauthProviders: null,
    runtimeConfig: null,
    session: {
      authenticated: true,
      user: {
        email: "personal@peal.example",
        id: "usr_personal",
        name: "Personal",
        twoFactorEnabled: false,
      },
      workspaces: [],
    },
    sessionError: null,
    sessions: [],
    workspaces: [makeEmptyWorkspaceRecord({ id: "ws_own", name: "Own", slug: "own" })],
  };

  it.effect("keeps the confirmation on screen when another account is signed in", () =>
    Effect.gen(function* () {
      const path = "/login?confirm=email";
      yield* liveBrowser(path, () => Promise.reject(new Error("offline")));
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.Login({ search: { confirm: "email" } }),
      }).pipe(Effect.provide(appLayer(path)));
      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      scene.resolve(LoadBrowserSessionCommand.make({}), signedIn);

      scene
        .expect(Locator.text("Your new address isn't confirmed yet", { exact: false }))
        .toExist();
      scene.expect(Locator.text("personal@peal.example", { exact: false })).toExist();
      scene.type(HtmlLocator.label("Email"), "work@peal.example");
      scene.type(HtmlLocator.label("Password"), "SyntheticPassword!1");
      scene.click(HtmlLocator.role("button", { name: "Sign in with email" }));
      scene.resolve(
        SubmitEmailAuthCommand.make({
          email: "work@peal.example",
          mode: "login",
          name: "",
          password: "SyntheticPassword!1",
        }),
        codeRequired,
      );
    }).pipe(Effect.scoped),
  );

  const signUp = (session: Schema.Json, pendingOAuthQuery = "") =>
    Effect.gen(function* () {
      const requested: string[] = [];
      yield* liveBrowser("/login?confirm=email", async (input) => {
        const { pathname } = new URL(input instanceof Request ? input.url : String(input));
        requested.push(pathname);
        if (pathname === "/api/auth/sign-up/email") {
          return Response.json({ token: null, user: { email: "work@peal.example", name: "Work" } });
        }

        return pathname === "/api/session"
          ? Response.json(session)
          : Response.json({}, { status: 404 });
      });
      const result = yield* SubmitEmailAuthCommand.make({
        email: "work@peal.example",
        mode: "signup",
        name: "Work",
        password: "SyntheticPassword!1",
        pendingOAuthQuery,
      }).effect;

      return { requested, result };
    }).pipe(Effect.scoped);

  it.live("asks to check the inbox when a sign-up leaves another account signed in", () =>
    Effect.gen(function* () {
      for (const oauthQuery of ["", "response_type=code&client_id=synthetic"]) {
        const { requested, result } = yield* signUp(signedIn.session, oauthQuery);
        expect(result).toMatchObject({
          ok: true,
          redirected: false,
          requiresEmailVerification: true,
        });
        // Another app is never connected to the account that happens to be signed in.
        expect(requested.filter((path) => path.startsWith("/api/auth/oauth2/"))).toEqual([]);
      }

      const own = yield* signUp({
        ...signedIn.session,
        user: { ...signedIn.session.user, email: "Work@peal.example" },
      });
      expect(own.result).toMatchObject({ ok: true, requiresEmailVerification: false });
    }),
  );

  it.effect("tells someone who signs up while signed in elsewhere to open their mail", () =>
    Effect.gen(function* () {
      yield* liveBrowser("/signup", () => Promise.reject(new Error("offline")));
      const scene = yield* HtmlScene.make(App, { route: AppRoute.Signup() }).pipe(
        Effect.provide(appLayer("/signup")),
      );
      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      scene.resolve(LoadBrowserSessionCommand.make({}), signedOut);
      scene.type(HtmlLocator.label("Email"), "work@peal.example");
      scene.type(HtmlLocator.label("Password"), "SyntheticPassword!1");
      scene.click(HtmlLocator.role("button", { name: "Create account" }));
      scene.resolve(
        SubmitEmailAuthCommand.make({
          email: "work@peal.example",
          mode: "signup",
          name: "",
          password: "SyntheticPassword!1",
        }),
        {
          ...codeRequired,
          bundle: signedIn,
          requiresEmailVerification: true,
          twoFactorRequired: false,
        },
      );

      scene.expect(HtmlLocator.role("heading", { name: "Check your email" })).toExist();
      scene.expect(HtmlLocator.role("button", { name: "Create account" })).toBeAbsent();
      scene.expect(HtmlLocator.role("button", { name: "Sign in" })).toExist();
    }).pipe(Effect.scoped),
  );

  it.effect("explains a link that failed to someone signed in to another account", () =>
    Effect.gen(function* () {
      const path = "/?error=TOKEN_EXPIRED";
      yield* liveBrowser(path, () => Promise.reject(new Error("offline")));
      const scene = yield* HtmlScene.make(App, { route: AppRoute.Index() }).pipe(
        Effect.provide(appLayer(path)),
      );
      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      scene.resolve(LoadBrowserSessionCommand.make({}), signedIn);
      scene.resolve(
        AppNavigation.WorkspaceIndex.replace({ params: { workspace: "own" } }),
        "navigated",
      );
      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

      scene
        .expect(Locator.text("You're signed in as personal@peal.example", { exact: false }))
        .toExist();
      scene.expect(Locator.text("This confirmation link has expired.", { exact: false })).toExist();
    }).pipe(Effect.scoped),
  );
});

describe("Members of a live workspace", () => {
  it.live("shows owners who each member is, and which invitations still work", () =>
    Effect.gen(function* () {
      const members = { usr_known: "editor", usr_owner: "owner", usr_unknown: "editor" };
      const sent = (invitedAt?: string) => ({
        email: "guest@peal.example",
        ...(invitedAt === undefined ? {} : { invitedAt }),
        role: "editor",
      });
      const reply = async (...[input, init]: Parameters<typeof fetch>) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/state")) {
          return Response.json({
            auditLogs: [],
            developerLogs: [],
            members: [
              { email: "ana@directory.example", id: "usr_known", name: "Ana Synthetic" },
              { email: "row@directory.example", id: "usr_owner", name: "Row" },
            ],
            oauthApps: [],
            saml: {
              acsUrl: "",
              domain: "",
              domainVerified: false,
              enabled: false,
              entityId: "",
              metadataUrl: "",
            },
            scim: {
              connectionId: "",
              enabled: true,
              endpointUrl: "",
              lastSyncedAt: "",
              syncedMembersCount: 1,
              tokenPrefix: "",
            },
          });
        }
        if (!url.includes("/rpc")) {
          return Response.json({}, { status: 404 });
        }
        const lines = (await new Response(init?.body ?? null).text())
          .split("\n")
          .filter((line) => line.includes('"tag"'))
          .map((line) => Schema.decodeSync(RpcRequest)(line))
          .map((request) => ({
            _tag: "Exit",
            exit: {
              _tag: "Success",
              value: request.tag.includes("WorkspaceMembers")
                ? {
                    erased: false,
                    invitations: {
                      inv_expired: sent("2026-01-01T09:00:00.000Z"),
                      inv_open: sent("2126-12-14T08:00:00.000Z"),
                      inv_undated: sent(),
                    },
                    members,
                    name: "Northstar",
                    slug: "northstar",
                    timeZone: "Europe/Paris",
                  }
                : null,
            },
            requestId: request.id,
          }));

        return new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(""), {
          headers: { "content-type": "application/ndjson" },
        });
      };
      yield* liveBrowser("/northstar/settings/members", reply);
      const { workspace } = yield* Effect.promise(() =>
        hydrateLiveWorkspaceDetailed(
          "ws_live",
          makeEmptyWorkspaceRecord({ id: "ws_live", name: "Northstar", slug: "northstar" }),
          {
            email: "owner@northstar.example",
            id: "usr_owner",
            name: "Owner",
            twoFactorEnabled: true,
          },
        ),
      );
      expect(workspace.members.map(({ email, id, name }) => ({ email, id, name }))).toEqual([
        { email: "ana@directory.example", id: "usr_known", name: "Ana Synthetic" },
        { email: "owner@northstar.example", id: "usr_owner", name: "Owner" },
        { email: "", id: "usr_unknown", name: "usr_unknown" },
      ]);
      expect(workspace.invitations.map(({ id, validity }) => ({ id, validity }))).toEqual([
        { id: "inv_expired", validity: "Expired. Send a new invitation." },
        { id: "inv_open", validity: "Expires Sat, Dec 28 · 09:00" },
        { id: "inv_undated", validity: "Expired. Send a new invitation." },
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("SAML settings", () => {
  it.effect("presents SAML as one way to sign in, not as a requirement", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const slug = snapshot.workspaces[0]?.slug ?? "";
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.SettingsSecurity({ params: { workspace: slug } }),
      }).pipe(Effect.provide(appLayer(`/${slug}/settings/security`)));
      scene.loaded("persistedWorkspace", snapshot);

      scene.expect(HtmlLocator.role("switch", { name: /^Sign in with SAML/u })).toExist();
      scene.expect(Locator.text("Require workspace members", { exact: false })).toBeAbsent();
      scene.expect(Locator.text("enforce", { exact: false })).toBeAbsent();
    }).pipe(Effect.scoped),
  );
});

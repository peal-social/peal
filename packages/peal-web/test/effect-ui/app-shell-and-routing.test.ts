import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Query, Router } from "effect/ui";
import { HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { closedPanel } from "#agent/panel-state.ts";
import {
  AccessUI,
  AllDomainUILayers,
  commandHeadersFor,
  NotificationsUI,
  ServerClientsLayer,
  SocialAccountsUI,
} from "#api/domain-ui.ts";
import {
  AppRuntimeServicesLayer,
  CurrentSessionQuery,
  SaveMeasurementChoiceCommand,
  ShowToastCommand,
  SignInSettingsQuery,
  SignOutCommand,
} from "#app-context.ts";
import { App, signupTwoStepLoginTargetOf, WorkspaceArea } from "#App.ts";
import { SetActiveWorkspaceCommand, TakeSignedOutNoticeCommand } from "#auth/commands.ts";
import { AuthService } from "#auth/service.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import { LoadAgentPanelCommand, SaveAgentPanelCommand } from "#browser/storage-commands.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizedRouteOf, responseStatusFor } from "#routes.ts";

const wsAlphaId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const wsBetaId = WorkspaceId.make("ws_2f7abae8d4fc420e99c99744895f3b20");
const userId = UserId.make("user_owner_synthetic");

const signedInUser = {
  activeWorkspaceId: wsAlphaId,
  email: "owner@example.invalid",
  emailVerified: true,
  id: userId,
  impersonatedBy: null,
  language: "en",
  name: "Synthetic Owner",
  role: "user",
  twoFactorEnabled: false,
};

const ssrInfra = Layer.mergeAll(
  AuthService.ssrLayer,
  BrowserStorage.ssrLayer,
  FetchHttpClient.layer,
);

const appDefaults = Layer.mergeAll(
  AllDomainUILayers.pipe(
    Layer.provide(commandHeadersFor(null)),
    Layer.provideMerge(ServerClientsLayer),
  ),
  ReadRouterHashCommand.toLayer(Effect.succeed(() => Effect.succeed(""))),
  Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
  AppRuntimeServicesLayer.pipe(Layer.provideMerge(ssrInfra)),
);

const baseAuthLayers = Layer.merge(
  appDefaults,
  Layer.mergeAll(
    SignInSettingsQuery.toLayer(
      Effect.succeed(() =>
        Effect.succeed({
          signInProviders: [],
          signUp: "open" as const,
          turnstileSiteKey: null,
        }),
      ),
    ),
    TakeSignedOutNoticeCommand.toLayer(Effect.succeed(() => Effect.succeed(null))),
    ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
    SaveMeasurementChoiceCommand.toLayer(
      Effect.succeed(({ choice }) =>
        Effect.succeed({ choice, decidedAt: "2026-12-08T10:00:00Z", ok: true }),
      ),
    ),
    SetActiveWorkspaceCommand.toLayer(Effect.succeed(() => Effect.void)),
    LoadAgentPanelCommand.toLayer(Effect.succeed(() => Effect.succeed(closedPanel))),
    SaveAgentPanelCommand.toLayer(Effect.succeed(() => Effect.void)),
  ),
);

describe("App Shell, Routing, Workspace Area & Concurrent SSR (Effect UI)", () => {
  it.effect("renders LoginPage on / when signed out and guards workspace routes cleanly", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const signedOutSession = CurrentSessionQuery.toLayer(
        Effect.succeed(() =>
          Effect.succeed({
            hasPassword: true,
            measurement: null,
            origin: "https://app.example.invalid",
            user: null,
          }),
        ),
      );

      // 1. Root `/` when signed out -> LoginPage
      const rootLayers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        Router.memory({ routes: AppRoute, url: "/" }),
        baseAuthLayers,
        signedOutSession,
        SignOutCommand.toLayer(Effect.succeed(() => Effect.void)),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, { route: AppRoute.Home() });
        yield* play.expect(Locator.text(tr.t("SignInPage.title"))).toExist();
      }).pipe(Effect.provide(rootLayers));

      // 2. Workspace route `/:wsId/posts` when signed out -> OAuth.signedOut guard, never workspace data
      const guardedLayers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        Router.memory({ routes: AppRoute, url: `/${wsAlphaId}/posts` }),
        baseAuthLayers,
        signedOutSession,
        SignOutCommand.toLayer(Effect.succeed(() => Effect.void)),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, {
          route: AppRoute.WorkspacePosts({ params: { workspaceId: wsAlphaId }, search: {} }),
        });
        yield* play.expect(Locator.text(tr.t("OAuth.signedOut"))).toExist();
        // Nothing failed: the reason is plain text, not an alert.
        yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
        yield* play
          .expect(HtmlLocator.role("link", { name: tr.t("SignInPage.submit") }))
          .toHaveAttribute("href", `/login?next=${encodeURIComponent(`/${wsAlphaId}/posts`)}`);
      }).pipe(Effect.provide(guardedLayers));

      // 3. Deep unknown route -> NotFoundPage
      const notFoundUrl = "/no/such/deep/path/here";
      const notFoundLayers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        Router.memory({ routes: AppRoute, url: notFoundUrl }),
        baseAuthLayers,
        signedOutSession,
        SignOutCommand.toLayer(Effect.succeed(() => Effect.void)),
      );

      yield* Effect.gen(function* () {
        const route = yield* Router.currentRoute(AppRoute);
        const play = yield* HtmlPlay.make(App, { route });
        yield* play.expect(Locator.text(tr.t("NotFoundPage.title"))).toExist();
      }).pipe(Effect.provide(notFoundLayers));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "renders setupFrame on /create when signed in and dispatches SignOutCommand on sign-out",
    () =>
      Effect.gen(function* () {
        const signOutRedirects: string[] = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          Router.memory({ routes: AppRoute, url: "/create" }),
          baseAuthLayers,
          CurrentSessionQuery.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                hasPassword: true,
                measurement: null,
                origin: "https://app.example.invalid",
                user: signedInUser,
              }),
            ),
          ),
          SignOutCommand.toLayer(
            Effect.succeed(({ redirectTo }) => {
              signOutRedirects.push(redirectTo);

              return Effect.void;
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, { route: AppRoute.CreateWorkspace() });
          yield* play.expect(Locator.text("Create a workspace")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Sign out" }));
          expect(signOutRedirects).toEqual(["/login"]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "WorkspaceArea opens Command Palette on Cmd+K, its Help page on ?, and lists workspaces in switcher",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const signOutRedirects: string[] = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          Router.memory({ routes: AppRoute, url: `/${wsAlphaId}` }),
          baseAuthLayers,
          SignOutCommand.toLayer(
            Effect.succeed(({ redirectTo }) => {
              signOutRedirects.push(redirectTo);

              return Effect.void;
            }),
          ),
          AccessUI.Members.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  invitations: {},
                  members: { [userId]: "owner" as const },
                  name: "Maple Alpha",
                  slug: Slug.make("maple-alpha"),
                  twoStepRequired: false,
                }),
              }),
            ),
          ),
          AccessUI.Workspaces.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                workspaces: [
                  {
                    name: "Maple Alpha",
                    role: "owner" as const,
                    slug: Slug.make("maple-alpha"),
                    twoStepRequired: false,
                    workspaceId: wsAlphaId,
                  },
                  {
                    name: "Maple Beta",
                    role: "admin" as const,
                    slug: Slug.make("maple-beta"),
                    twoStepRequired: false,
                    workspaceId: wsBetaId,
                  },
                ],
              }),
            ),
          ),
          NotificationsUI.Unread.toLayer(Effect.succeed(() => Effect.succeed({ count: 3 }))),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(WorkspaceArea, {
            locale: "en",
            measurement: null,
            origin: "https://app.example.invalid",
            route: AppRoute.WorkspaceHome({ params: { workspaceId: wsAlphaId } }),
            user: signedInUser,
            workspaceId: wsAlphaId,
          });

          // Sidebar displays active workspace name and unread count.
          yield* play.expect(Locator.text("Maple Alpha")).toExist();

          // Mod+K (Ctrl+K on non-Mac headless runtime) toggles Command Palette open & closed.
          yield* play.press("k", { ctrl: true });
          yield* play.expect(HtmlLocator.role("dialog")).toExist();
          yield* play.press("k", { ctrl: true });
          yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent();
          // A palette closed any other way opens no sheet when it settles.
          play.root.send({ _tag: "SettledCommandMenu", open: false });
          yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent();

          // `?` opens the Command Palette on its Help page, named by its scope chip.
          yield* play.press("?", { shift: true });
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("CommandMenu.groups.help") }))
            .toExist();
          yield* play.expect(Locator.text(tr.t("CommandMenu.help.status"))).toExist();

          // Keyboard shortcuts on the Help page closes the palette, and opens the
          // sheet in its place once the palette's Dialog reports it settled
          // closed. The test host runs none of the kit's DOM mounts, so it
          // never settles: the case sends what the kit's `Settled` maps to.
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("listbox"),
              Locator.text(tr.t("CommandMenu.shortcuts")),
            ),
          );
          yield* play.expect(Locator.text(tr.t("CommandMenu.help.status"))).toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Shortcuts.title") }))
            .toBeAbsent();
          play.root.send({ _tag: "SettledCommandMenu", open: false });
          yield* play
            .expect(HtmlLocator.role("dialog", { name: tr.t("Shortcuts.title") }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("searchbox", { name: tr.t("Shortcuts.search") }))
            .toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Shortcuts.close") }));
          yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent();

          // Workspace switcher lists both workspaces.
          yield* play.click(HtmlLocator.role("button", { name: "Maple Alpha" }));
          yield* play.expect(Locator.text("Maple Beta")).toExist();

          // Mobile navigation drawer opens, closes when clicking a sidebar link,
          // and its account menu does not duplicate top-level Agent navigation.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("WorkspaceShell.openMenu") }));
          const drawer = HtmlLocator.role("dialog");
          yield* play.expect(drawer).toExist();
          yield* play.click(
            Locator.inside(
              drawer,
              HtmlLocator.role("link", { name: tr.t("WorkspaceShell.pages.channels") }),
            ),
          );
          yield* play.expect(drawer).toBeAbsent();

          // The rail's account menu holds the sidebar's old footer (Settings,
          // the theme, Sign out) but not the agent, which the rail holds;
          // choosing Profile closes it.
          yield* play.click(HtmlLocator.role("button", { name: signedInUser.name }));
          const accountMenu = HtmlLocator.role("menu");
          yield* play.expect(accountMenu).toExist();
          yield* play
            .expect(Locator.inside(accountMenu, Locator.text(tr.t("WorkspaceShell.pages.agent"))))
            .toBeAbsent();
          yield* play
            .expect(
              Locator.inside(
                accountMenu,
                HtmlLocator.role("menuitem", {
                  name: new RegExp(`^${tr.t("WorkspaceShell.sections.settings")}`, "u"),
                }),
              ),
            )
            .toExist();
          yield* play
            .expect(
              Locator.inside(
                accountMenu,
                HtmlLocator.role("menuitemradio", { name: tr.t("CommandMenu.theme.dark") }),
              ),
            )
            .toExist();
          yield* play
            .expect(
              Locator.inside(
                accountMenu,
                HtmlLocator.role("menuitem", { name: tr.t("UserMenu.signOut") }),
              ),
            )
            .toExist();
          yield* play.click(
            Locator.inside(
              accountMenu,
              HtmlLocator.role("menuitem", { name: tr.t("WorkspaceShell.pages.account") }),
            ),
          );
          yield* play.expect(accountMenu).toBeAbsent();

          // The rail's Help opens the command menu on its Help page, as ? does.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("WorkspaceShell.help") }));
          yield* play.expect(Locator.text(tr.t("CommandMenu.help.status"))).toExist();
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "concurrent SSR renders of App isolate English vs French locales and per-request Query caches",
    () =>
      Effect.gen(function* () {
        const signedOutSession = CurrentSessionQuery.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              hasPassword: true,
              measurement: null,
              origin: "https://app.example.invalid",
              user: null,
            }),
          ),
        );

        const renderLocale = (locale: "en" | "fr") => {
          const route = localizedRouteOf(AppRoute.Login({ search: {} }), locale);

          const requestLayer = Layer.mergeAll(
            Query.layer(),
            Router.memory({ routes: AppRoute, url: locale === "fr" ? "/fr/login" : "/login" }),
            baseAuthLayers,
            signedOutSession,
            SignOutCommand.toLayer(Effect.succeed(() => Effect.void)),
          );

          return HtmlServer.renderToHtml(App, { route }, { budget: 0, static: true }).pipe(
            Effect.provide(requestLayer),
          );
        };

        const [enResult, frResult] = yield* Effect.all([renderLocale("en"), renderLocale("fr")], {
          concurrency: "unbounded",
        });

        const trEn = createTranslator("en");
        const trFr = createTranslator("fr");

        expect(enResult.html).toContain(trEn.t("SignInPage.title"));
        expect(enResult.html).not.toContain(trFr.t("SignInPage.title"));
        expect(frResult.html).toContain(trFr.t("SignInPage.title"));
        expect(frResult.html).not.toContain(trEn.t("SignInPage.title"));
      }),
  );

  it("returns HTTP 404 for unknown English and French routes and 200 for known routes", () => {
    const statusOf = (url: string) => {
      const matched = AppRoute.resolve(url);

      expect(Option.isSome(matched)).toBe(true);

      return Option.isSome(matched) ? responseStatusFor(matched.value.route) : -1;
    };

    expect(statusOf("/nonexistent/foo/bar")).toBe(404);
    expect(statusOf("/fr/nonexistent/foo/bar")).toBe(404);
    expect(statusOf("/admin/nonexistent")).toBe(404);
    expect(statusOf("/fr/admin/nonexistent")).toBe(404);

    expect(statusOf("/")).toBe(200);
    expect(statusOf("/fr")).toBe(200);
    expect(statusOf("/login")).toBe(200);
    expect(statusOf("/fr/login")).toBe(200);
    expect(statusOf("/cancel")).toBe(200);
    expect(statusOf("/fr/cancel")).toBe(200);
  });

  it("redirects /signup?from=provider&error=two_step_password to localized /login preserving next or invitation", () => {
    const frTarget = signupTwoStepLoginTargetOf(
      AppRoute.Signup({ search: { error: "two_step_password", from: "provider" } }),
      "fr",
    );

    expect(frTarget !== null ? AppRoute.print(frTarget) : null).toBe(
      "/fr/login?error=two_step_password&from=provider",
    );

    const inviteTarget = signupTwoStepLoginTargetOf(
      AppRoute.Signup({
        search: {
          error: "two_step_password",
          from: "provider",
          invitation: "inv_0123456789abcdef0123456789abcdef",
        },
      }),
      "en",
    );

    expect(inviteTarget !== null ? AppRoute.print(inviteTarget) : null).toBe(
      "/login?error=two_step_password&from=provider&next=%2Finvitations%2Finv_0123456789abcdef0123456789abcdef",
    );

    expect(
      signupTwoStepLoginTargetOf(
        AppRoute.Signup({ search: { error: "access_denied", from: "provider" } }),
        "en",
      ),
    ).toBeNull();
    expect(
      signupTwoStepLoginTargetOf(AppRoute.Signup({ search: { error: "two_step_password" } }), "en"),
    ).toBeNull();
  });
});

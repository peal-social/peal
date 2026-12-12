// The public pages on the signed-out column (DESIGN.md, Signed-out pages):
// one heading and the column's main on each, the contract functions' words,
// labels and buttons all shown (Code de la consommation L215-1-1 and
// L221-21), every scope an application asks for shown with Deny next to
// Allow, a partner's look on its hosted pages, and focus on the heading when
// a page gives way to its status.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema } from "effect";
import { Query, Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccessUI } from "#api/domain-ui.ts";
import { AuthOAuthConsentCommand, AuthOAuthContinueCommand } from "#auth/commands.ts";
import { AuthError } from "#auth/service.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import {
  CompletePlatformCallbackCommand,
  RememberConnectLinkCommand,
  SubmitPlatformChoiceCommand,
} from "#browser/storage-commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import { PlatformConnectCallbackPage } from "#pages/connect-callback.ts";
import {
  ConnectLinkPage,
  ContractPage,
  desiredDayOf,
  OAuthConsentPage,
  OAuthWorkspacePage,
  renderContractPage,
  renderDataDeletionPage,
} from "#pages/public.ts";
import { notFoundPage, signedOutFrame } from "#pages/signed-out.ts";
import type { HostedBrand } from "#pages/signed-out.ts";
import { AppRoute } from "#routes.ts";
import {
  AdsCallbackWorkbenchCases,
  ConnectLinkWorkbenchCases,
  ContractWorkbenchCases,
  OAuthConsentWorkbenchCases,
  OAuthWorkspaceWorkbenchCases,
  PlatformCallbackWorkbenchCases,
  PublicStatusWorkbenchCases,
  ReviewWorkbenchCases,
} from "#workbench.cases.ts";

const unexpected = () => Effect.die(new Error("unexpected command call in test"));

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");

// Answers the page's own requests to the server, on the page's origin,
// then puts fetch and the location back.
const fetchAnswering = (answer: (url: string) => Response) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const original = { fetch: globalThis.fetch, location: globalThis.location };

      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: { href: "http://app.test/", origin: "http://app.test", pathname: "/" },
      });
      globalThis.fetch = (async (input) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

        return answer(url);
      }) as typeof fetch;

      return original;
    }),
    (original) =>
      Effect.sync(() => {
        globalThis.fetch = original.fetch;
        Object.defineProperty(globalThis, "location", {
          configurable: true,
          value: original.location,
        });
      }),
  );

const ContractHost = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "PublicContractHost",
  props: Schema.Struct({
    kind: Schema.Literals(["cancel", "withdraw"]),
    locale: Schema.Literals(["en", "fr"]),
  }),
}).make({
  init: () => null,
  update: {},
  view: (h) => renderContractPage(h, { kind: h.props.kind, locale: h.props.locale, token: null }),
});

const NotFoundHost = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "PublicNotFoundHost",
  props: Schema.Struct({ locale: Schema.Literals(["en", "fr"]) }),
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    notFoundPage(h, { locale: h.props.locale, path: "/", tr: createTranslator(h.props.locale) }),
});

describe("public pages on the signed-out column", () => {
  it.effect("mounts every public workbench case with one heading in the column's main", () =>
    Effect.gen(function* () {
      const plays = [
        ...(yield* Effect.forEach(Object.values(PublicStatusWorkbenchCases), HtmlPlay.fromCase, {
          concurrency: 1,
        })),
        ...(yield* Effect.forEach(Object.values(ContractWorkbenchCases), HtmlPlay.fromCase, {
          concurrency: 1,
        })),
        ...(yield* Effect.forEach(Object.values(OAuthWorkspaceWorkbenchCases), HtmlPlay.fromCase, {
          concurrency: 1,
        })),
        ...(yield* Effect.forEach(Object.values(OAuthConsentWorkbenchCases), HtmlPlay.fromCase, {
          concurrency: 1,
        })),
        ...(yield* Effect.forEach(Object.values(ConnectLinkWorkbenchCases), HtmlPlay.fromCase, {
          concurrency: 1,
        })),
        ...(yield* Effect.forEach(
          Object.values(PlatformCallbackWorkbenchCases),
          HtmlPlay.fromCase,
          { concurrency: 1 },
        )),
        ...(yield* Effect.forEach(Object.values(AdsCallbackWorkbenchCases), HtmlPlay.fromCase, {
          concurrency: 1,
        })),
        ...(yield* Effect.forEach(Object.values(ReviewWorkbenchCases), HtmlPlay.fromCase, {
          concurrency: 1,
        })),
      ];

      for (const play of plays) {
        yield* play.expect(HtmlLocator.role("heading", { level: 1 })).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("main")).toExist();
        yield* play.expect(HtmlLocator.role("link", { name: "Français" })).toExist();
      }
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("says an address holds nothing and leads home, in each language", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const trFr = createTranslator("fr");
      const en = yield* HtmlPlay.make(NotFoundHost, { locale: "en" });

      yield* en
        .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("NotFoundPage.title") }))
        .toExist();
      yield* en.expect(Locator.text(tr.t("NotFoundPage.description"))).toExist();
      yield* en
        .expect(HtmlLocator.role("link", { name: tr.t("NotFoundPage.home") }))
        .toHaveAttribute("href", "/");

      const fr = yield* HtmlPlay.make(NotFoundHost, { locale: "fr" });

      yield* fr
        .expect(HtmlLocator.role("link", { name: trFr.t("NotFoundPage.home") }))
        .toHaveAttribute("href", "/fr");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "keeps the cancellation's words, labels and buttons, then moves focus to the heading once sent",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const sent: string[] = [];

        yield* fetchAnswering((url) => {
          if (url.endsWith("/api/contract-functions")) {
            return Response.json({ enabled: true });
          }

          if (url.endsWith("/api/contract-requests")) {
            sent.push(url);

            return Response.json({ receivedAt: "2026-12-06T09:30:00Z" });
          }

          return new Response("not mocked", { status: 404 });
        });

        const play = yield* HtmlPlay.make(ContractHost, { kind: "cancel", locale: "en" });

        yield* play
          .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("Contract.cancel.title") }))
          .toExist();
        yield* play.expect(Locator.text(tr.t("Contract.cancel.description"))).toExist();

        const name = HtmlLocator.label(tr.t("Contract.fields.name"));
        const email = HtmlLocator.label(tr.t("Contract.fields.email"));

        yield* play.expect(name).toExist();
        yield* play.expect(email).toExist();
        yield* play.expect(HtmlLocator.label(tr.t("Contract.fields.contract"))).toExist();
        yield* play.expect(HtmlLocator.label(tr.t("Contract.fields.desiredOn"))).toExist();

        yield* play.type(name, "Robin Example");
        yield* play.type(email, "robin@example.invalid");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Contract.continue") }));

        // The summary: both answers shown, each under its own exact label.
        yield* play.expect(Locator.text(tr.t("Contract.cancel.summaryTitle"))).toExist();
        yield* play.expect(HtmlLocator.role("button", { name: tr.t("Contract.modify") })).toExist();

        const notify = HtmlLocator.role("button", { name: tr.t("Contract.cancel.notify") });

        yield* play.expect(notify).toExist();
        yield* play.click(notify);

        // The heading is the status now, and focus is on it.
        yield* play
          .expect(
            HtmlLocator.role("heading", { level: 1, name: tr.t("Contract.cancel.doneTitle") }),
          )
          .toBeFocused();
        yield* play.expect(HtmlLocator.role("heading", { level: 1 })).toHaveCount(1);
        yield* play.expect(Locator.text(tr.t("Contract.cancel.description"))).toExist();
        expect(sent).toHaveLength(1);
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "shows the day wanted in the French summary, with the button that notifies the cancellation (L215-1-1)",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("fr");

        // The law's words: the consumer must be able to « notifier la résiliation ».
        expect(tr.t("Contract.cancel.notify")).toBe("Notifier la résiliation");
        expect(tr.t("Contract.confirmation.apply", { kind: "cancellation" })).toBe(
          "Notifier la résiliation",
        );
        expect(tr.t("Billing.cancel.confirm")).toBe("Notifier la résiliation");

        yield* fetchAnswering(() => Response.json({ enabled: true }));

        const play = yield* HtmlPlay.make(ContractHost, { kind: "cancel", locale: "fr" });

        yield* play.type(HtmlLocator.label(tr.t("Contract.fields.name")), "Robin Exemple");
        yield* play.type(HtmlLocator.label(tr.t("Contract.fields.email")), "robin@example.invalid");
        yield* play.type(HtmlLocator.label(tr.t("Contract.fields.desiredOn")), "2027-03-31");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Contract.continue") }));

        const day = desiredDayOf("2027-03-31", "fr");

        expect(day).not.toBeNull();
        expect(day).toContain("2027");
        yield* play.expect(Locator.text(tr.t("Contract.summary.desiredOn"))).toExist();
        yield* play.expect(Locator.text(day ?? "")).toExist();
        yield* play.expect(Locator.text(tr.t("Contract.summary.desiredOnNone"))).toBeAbsent();
        yield* play
          .expect(HtmlLocator.role("button", { name: tr.t("Contract.cancel.notify") }))
          .toExist();

        // Back to the form, the day emptied: the summary says when it ends instead.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Contract.modify") }));
        yield* play.type(HtmlLocator.label(tr.t("Contract.fields.desiredOn")), "");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Contract.continue") }));
        yield* play.expect(Locator.text(tr.t("Contract.summary.desiredOnNone"))).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("keeps the withdrawal's words and its button's exact label, in French", () =>
    Effect.gen(function* () {
      const tr = createTranslator("fr");

      yield* fetchAnswering(() => Response.json({ enabled: true }));

      const play = yield* HtmlPlay.make(ContractHost, { kind: "withdraw", locale: "fr" });

      yield* play
        .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("Contract.withdraw.title") }))
        .toExist();
      yield* play.expect(Locator.text(tr.t("Contract.withdraw.description"))).toExist();
      // Withdrawing asks for no day: the contract ends at once.
      yield* play.expect(HtmlLocator.label(tr.t("Contract.fields.desiredOn"))).toBeAbsent();

      yield* play.type(HtmlLocator.label(tr.t("Contract.fields.name")), "Robin Exemple");
      yield* play.type(HtmlLocator.label(tr.t("Contract.fields.email")), "robin@example.invalid");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Contract.continue") }));

      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("Contract.withdraw.notify") }))
        .toExist();
      yield* play.expect(HtmlLocator.role("button", { name: tr.t("Contract.modify") })).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "shows every scope asked for, and Deny answers no as readily as Allow answers yes",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const answers: boolean[] = [];
        const scopes = [
          "openid",
          "profile",
          "workspace:read",
          "workspace:publish",
          "workspace:ads",
        ];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          AccessUI.Workspaces.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                workspaces: [
                  {
                    name: "Synthetic Bakery",
                    role: "owner" as const,
                    slug: Slug.make("synthetic-bakery"),
                    twoStepRequired: false,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          AuthOAuthConsentCommand.toLayer(
            Effect.succeed(({ accept }) => {
              answers.push(accept);

              return Effect.succeed({ redirected: false });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(OAuthConsentPage, {
            activeWorkspaceId: wsId,
            clientId: "synthetic-client",
            locale: "en",
            rawScope: scopes.join(" "),
            signedIn: true,
          });

          for (const scope of scopes) {
            yield* play.expect(Locator.text(scope)).toExist();
          }

          yield* play
            .expect(
              Locator.text(
                tr.t("OAuth.consent.context", {
                  client: "synthetic-client",
                  workspace: "Synthetic Bakery",
                }),
              ),
            )
            .toExist();

          // Each choice the person may leave out is a toggle that says its state.
          const publishOn = HtmlLocator.role("button", {
            name: tr.t("OAuth.consent.publishToggle", { state: "on" }),
          });

          yield* play.expect(publishOn).toHaveAttribute("aria-pressed", "true");
          yield* play.click(publishOn);
          yield* play
            .expect(
              HtmlLocator.role("button", {
                name: tr.t("OAuth.consent.publishToggle", { state: "off" }),
              }),
            )
            .toHaveAttribute("aria-pressed", "false");
          yield* play
            .expect(
              HtmlLocator.role("button", {
                name: tr.t("OAuth.consent.adsToggle", { state: "on" }),
              }),
            )
            .toHaveAttribute("aria-pressed", "true");

          const deny = HtmlLocator.role("button", { name: tr.t("OAuth.device.deny") });
          const allow = HtmlLocator.role("button", { name: tr.t("OAuth.device.approve") });

          yield* play.expect(deny).toBeDisabled(false);
          yield* play.expect(allow).toBeDisabled(false);
          yield* play.click(deny);

          expect(answers).toEqual([false]);
          yield* play.expect(Locator.text(tr.t("OAuth.device.approved"))).toExist();
          // Answered: neither answer sends again.
          yield* play.expect(deny).toBeDisabled();
          yield* play.expect(allow).toBeDisabled();
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect("shows a partner's name in the mark's place on its hosted link", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(ConnectLinkWorkbenchCases.hosted);

      yield* play.expect(Locator.text("Acme Embed")).toExist();
      yield* play.expect(HtmlLocator.role("link", { name: "Peal" })).toBeAbsent();
      yield* play.expect(HtmlLocator.label("Your Bluesky handle")).toExist();
      yield* play.expect(HtmlLocator.label("App password")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("moves focus to the heading when a callback gives way to its failure", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const layers = Layer.mergeAll(
        TestHost.layer(),
        CompletePlatformCallbackCommand.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              _tag: "Failed" as const,
              message: "The platform refused the connection.",
              workspaceId: wsId,
            }),
          ),
        ),
        SubmitPlatformChoiceCommand.toLayer(Effect.succeed(unexpected)),
        Router.static({ routes: AppRoute, url: "/connect/linkedin/callback" }),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PlatformConnectCallbackPage, {
          code: "synthetic-code",
          error: null,
          iss: null,
          locale: "en",
          platform: "linkedin",
          state: "synthetic-state",
        });

        const heading = HtmlLocator.role("heading", {
          level: 1,
          name: tr.t("ConnectCallbackPage.failedTitle"),
        });

        yield* play.expect(heading).toBeFocused();
        yield* play.expect(HtmlLocator.role("alert")).toHaveText(/The platform refused/u);
        yield* play
          .expect(HtmlLocator.role("link", { name: tr.t("ConnectCallbackPage.toChannels") }))
          .toHaveAttribute("href", `/${wsId}/channels`);
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );
  it.effect("names the outcome in the heading once a contract request is confirmed", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");

      yield* fetchAnswering((url) => {
        if (url.endsWith("/api/contract-requests/preview")) {
          return Response.json({
            contracts: [{ plan: "pro", workspaceId: "ws_synthetic", workspaceName: "Bakery" }],
            desiredAt: null,
            kind: "cancellation",
            receivedAt: "2026-12-06T09:30:00Z",
          });
        }

        if (url.endsWith("/api/contract-requests/confirm")) {
          return Response.json({
            effectiveAt: null,
            kind: "cancellation",
            refusal: null,
            status: "pending",
          });
        }

        return new Response("not mocked", { status: 404 });
      });

      const play = yield* HtmlPlay.make(ContractPage, {
        kind: "request",
        locale: "en",
        token: Redacted.make("synthetic-request-token"),
      });

      yield* play.click(
        HtmlLocator.role("button", {
          name: tr.t("Contract.confirmation.apply", { kind: "cancellation" }),
        }),
      );

      yield* play
        .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("Contract.cancel.doneTitle") }))
        .toBeFocused();
      yield* play.expect(Locator.text(tr.t("Contract.confirmation.pending"))).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("names the connection in the heading once a link's one account connects", () =>
    Effect.gen(function* () {
      yield* fetchAnswering((url) => {
        if (url.endsWith("/api/connect-links/hosted")) {
          return Response.json({
            connect: [{ platform: "bluesky", server: false, signIn: "secret" }],
            partner: null,
            platforms: ["bluesky"],
            returnUrl: null,
            status: "open",
            waiting: ["bluesky"],
            workspaceName: "Synthetic Bakery",
          });
        }

        if (url.endsWith("/api/connect-links/secret")) {
          return Response.json({ handles: ["bakery.bsky.social"] });
        }

        return new Response("not mocked", { status: 404 });
      });

      const tr = createTranslator("en");
      const layers = Layer.mergeAll(
        TestHost.layer(),
        ReadRouterHashCommand.toLayer(Effect.succeed(() => Effect.succeed(""))),
        RememberConnectLinkCommand.toLayer(Effect.succeed(() => Effect.void)),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ConnectLinkPage, {
          locale: "en",
          token: Redacted.make("synthetic-link-token"),
        });

        yield* play.type(HtmlLocator.label("Your Bluesky handle"), "bakery.bsky.social");
        yield* play.type(HtmlLocator.label("App password"), "synthetic-app-password");
        yield* play.submit(Locator.tag("form"));

        yield* play
          .expect(
            HtmlLocator.role("heading", {
              level: 1,
              name: tr.t("ConnectLink.connectedTitle", { count: 1 }),
            }),
          )
          .toBeFocused();
        yield* play.expect(Locator.text("bakery.bsky.social is connected.")).toExist();
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect("shows a data deletion status only for a code the server could have made", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const DeletionHost = Html.component({
        message: Schema.Never,
        model: Schema.Null,
        name: "PublicDeletionHost",
        props: Schema.Struct({ code: Schema.String }),
      }).make({
        init: () => null,
        update: {},
        view: (h) => renderDataDeletionPage(h, { code: h.props.code, locale: "en" }),
      });

      const valid = yield* HtmlPlay.make(DeletionHost, { code: "Abc_123-xyz" });

      yield* valid
        .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("DataDeletionPage.title") }))
        .toExist();
      yield* valid.expect(Locator.text("Abc_123-xyz")).toExist();

      const odd = yield* HtmlPlay.make(DeletionHost, { code: "a?b=<x>" });

      yield* odd
        .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("NotFoundPage.title") }))
        .toExist();
      yield* odd.expect(Locator.text("a?b=<x>")).toBeAbsent();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});

const BrandHost = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "PublicBrandHost",
  props: Schema.Struct({
    accentColor: Schema.NullOr(Schema.String),
    logoUrl: Schema.NullOr(Schema.String),
  }),
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const brand: HostedBrand = {
      accentColor: h.props.accentColor,
      logoUrl: h.props.logoUrl,
      name: "Acme Embed",
    };

    return signedOutFrame(
      h,
      { brand, locale: "en", path: "/connect/link", title: "Connect an account" },
      h.p("content"),
    );
  },
});

describe("a partner's look on its hosted pages", () => {
  it.effect("draws the accent only from a six-digit hex colour", () =>
    Effect.gen(function* () {
      const unsafe = yield* HtmlPlay.make(BrandHost, {
        accentColor: "red;background:url(x)",
        logoUrl: null,
      });

      yield* unsafe.expect(Locator.attr("data-slot", "brand-accent")).toBeAbsent();
      yield* unsafe.expect(Locator.text("Acme Embed")).toExist();

      const hex = yield* HtmlPlay.make(BrandHost, { accentColor: "#1D4ED8", logoUrl: null });

      yield* hex.expect(Locator.attr("data-slot", "brand-accent")).toHaveCount(1);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("shows the partner's logo, named and 48px tall, and no link to Peal", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(BrandHost, {
        accentColor: null,
        logoUrl: "https://cdn.example.com/acme-embed.svg",
      });
      const logo = HtmlLocator.role("img", { name: "Acme Embed" });

      yield* play.expect(logo).toHaveAttribute("height", "48");
      yield* play.expect(logo).toHaveAttribute("src", "https://cdn.example.com/acme-embed.svg");
      yield* play.expect(HtmlLocator.role("link", { name: "Peal" })).toBeAbsent();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});

describe("OAuth pages localize empty state and authorization failures in French", () => {
  it.effect("renders French empty state and continue failure on OAuthWorkspacePage", () =>
    Effect.gen(function* () {
      const fr = createTranslator("fr");

      const emptyLayer = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        AccessUI.Workspaces.toLayer(Effect.succeed(() => Effect.succeed({ workspaces: [] }))),
        AuthOAuthContinueCommand.toLayer(Effect.succeed(unexpected)),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(OAuthWorkspacePage, {
          locale: "fr",
          signedIn: true,
        });
        yield* play.expect(Locator.text(fr.t("OAuth.workspace.emptyTitle"))).toExist();
        yield* play.expect(Locator.text(fr.t("OAuth.workspace.empty"))).toExist();
      }).pipe(Effect.provide(emptyLayer));

      const failLayer = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        AccessUI.Workspaces.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              workspaces: [
                {
                  name: "Atelier Nord",
                  role: "owner" as const,
                  slug: Slug.make("atelier-nord"),
                  twoStepRequired: false,
                  workspaceId: wsId,
                },
              ],
            }),
          ),
        ),
        AuthOAuthContinueCommand.toLayer(
          Effect.succeed(() =>
            Effect.fail(new AuthError({ code: "OAUTH_FAILED", message: "failed", status: 500 })),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(OAuthWorkspacePage, {
          locale: "fr",
          signedIn: true,
        });
        yield* play.click(
          HtmlLocator.role("button", {
            name: fr.t("OAuth.workspace.continueWith", { workspace: "Atelier Nord" }),
          }),
        );
        yield* play.expect(HtmlLocator.role("alert")).toHaveText(fr.t("OAuth.workspace.failed"));
      }).pipe(Effect.provide(failLayer));
    }).pipe(Effect.scoped),
  );

  it.effect("renders French failure alert on OAuthConsentPage when authorization fails", () =>
    Effect.gen(function* () {
      const fr = createTranslator("fr");

      const layer = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        AccessUI.Workspaces.toLayer(Effect.succeed(() => Effect.succeed({ workspaces: [] }))),
        AuthOAuthConsentCommand.toLayer(
          Effect.succeed(() =>
            Effect.fail(new AuthError({ code: "OAUTH_FAILED", message: "failed", status: 500 })),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(OAuthConsentPage, {
          activeWorkspaceId: wsId,
          clientId: "cli_test",
          locale: "fr",
          rawScope: "post:read",
          signedIn: true,
        });
        yield* play.click(HtmlLocator.role("button", { name: fr.t("OAuth.consent.allow") }));
        yield* play.expect(HtmlLocator.role("alert")).toHaveText(fr.t("OAuth.consent.failed"));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );
});

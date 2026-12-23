import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import {
  verifyTwoFactorBackupCodeRemote,
  verifyTwoFactorTotpRemote,
} from "../src/api/PealBackendClient.ts";
import { App } from "../src/App.ts";
import { SubmitEmailAuthCommand, VerifyTwoFactorCommand } from "../src/app/AppCommands.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const appLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_northstar"),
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
      const realFetch = globalThis.fetch;
      const fakeFetch = async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const text = await new Response(init?.body ?? null).text();
        sent.push(Schema.decodeSync(TrustBody)(text).trustDevice);

        return Response.json({ token: "synthetic" });
      };
      const location = {
        href: "https://app.peal.example/login",
        origin: "https://app.peal.example",
        pathname: "/login",
        protocol: "https:",
      };
      const sessionStorage = {
        getItem: () => null,
        removeItem: () => undefined,
        setItem: () => undefined,
      };
      const saved = (["location", "window"] as const).map(
        (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
      );
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          globalThis.fetch = Object.assign(fakeFetch, realFetch);
          Object.defineProperty(globalThis, "location", { configurable: true, value: location });
          Object.defineProperty(globalThis, "window", {
            configurable: true,
            value: { location, sessionStorage },
          });
        }),
        () =>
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

describe("SAML settings", () => {
  it.effect("presents SAML as one way to sign in, not as a requirement", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const slug = snapshot.workspaces[0]?.slug ?? "";
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.SettingsSecurity({ params: { workspace: slug } }),
      }).pipe(Effect.provide(appLayer(`/${slug}/settings/security`)));
      scene.loaded("persistedWorkspace", snapshot);

      scene.expect(HtmlLocator.role("switch", { name: /^Allow sign-in with SAML/u })).toExist();
      scene.expect(Locator.text("Require workspace members")).toBeAbsent();
      scene.expect(Locator.text("enforce")).toBeAbsent();
    }).pipe(Effect.scoped),
  );
});

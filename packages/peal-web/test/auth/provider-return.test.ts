import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import type { SessionUser } from "#app-context.ts";
import { providerReturnTargetOf } from "#App.ts";
import { signInReturn, signUpReturn } from "#auth/provider-return.ts";
import { AppRoute, unwrapLocaleRoute } from "#routes.ts";

// As the pages write their paths, in French.
const localized = (href: string) => `/fr${href}`;

const invitation = "0b9f1c2e-4f2a-4d4b-9a51-3c1f6f0a2b7e";

describe(signUpReturn, () => {
  it("sends a new account to the app, and a refusal back to the page", () => {
    expect(signUpReturn(null, localized)).toStrictEqual({
      errorPath: "/fr/signup?from=provider",
      next: "/fr/",
      signUp: { invitationId: null, newUserPath: "/fr/" },
    });
  });

  // An account that existed signs in from the invitation's sign-up page:
  // it lands on the invitation, as a new one does.
  it("sends every account back to the invitation it came from", () => {
    expect(signUpReturn(invitation, localized)).toStrictEqual({
      errorPath: `/fr/signup?invitation=${invitation}&from=provider`,
      next: `/fr/invitations/${invitation}`,
      signUp: {
        invitationId: invitation,
        newUserPath: `/fr/invitations/${invitation}`,
      },
    });
  });
});

describe(signInReturn, () => {
  // The authorization server sends its own refusals to the sign-in page
  // too, without the mark: the page tells them from the provider's.
  it("marks a refusal as the provider's, and keeps where to go next", () => {
    expect(signInReturn("/device?code=ABCD", localized, false)).toStrictEqual({
      errorPath: "/fr/login?next=%2Fdevice%3Fcode%3DABCD&from=provider",
      next: "/fr/login?next=%2Fdevice%3Fcode%3DABCD&from=provider",
    });
  });

  // Where anyone may sign up, an unknown address gets its account on the
  // sign-in page, and goes on where it was going.
  it("makes an account where anyone may sign up", () => {
    expect(signInReturn("/device?code=ABCD", localized, true)).toStrictEqual({
      errorPath: "/fr/login?next=%2Fdevice%3Fcode%3DABCD&from=provider",
      next: "/fr/login?next=%2Fdevice%3Fcode%3DABCD&from=provider",
      signUp: {
        invitationId: null,
        newUserPath: "/fr/login?next=%2Fdevice%3Fcode%3DABCD&from=provider",
      },
    });
  });
});

const signedInUser = (overrides: Partial<SessionUser> = {}): SessionUser => ({
  activeWorkspaceId: "ws_alpha",
  email: "ada@example.test",
  emailVerified: true,
  id: "user_1",
  impersonatedBy: null,
  language: "en",
  name: "Ada",
  role: "user",
  twoFactorEnabled: false,
  ...overrides,
});

describe(providerReturnTargetOf, () => {
  it("lands a signed-in user returning from a provider in their account's language", () => {
    const target = providerReturnTargetOf(
      AppRoute.Login({ search: { from: "provider", next: "/" } }),
      "fr",
      signedInUser({ activeWorkspaceId: "ws_alpha", language: "en" }),
    );

    expect(target).not.toBeNull();
    expect(AppRoute.print(target!)).toBe("/ws_alpha");

    const frTarget = providerReturnTargetOf(
      AppRoute.Login({ search: { from: "provider", next: "/device?user_code=ABCD" } }),
      "en",
      signedInUser({ language: "fr" }),
    );

    expect(frTarget).not.toBeNull();
    expect(AppRoute.print(frTarget!)).toBe("/fr/device?user_code=ABCD");
  });

  it("stays on the login page when an error is present, from=provider is absent, or signed out", () => {
    expect(
      providerReturnTargetOf(
        AppRoute.Login({ search: { error: "two_step_password", from: "provider", next: "/" } }),
        "en",
        signedInUser(),
      ),
    ).toBeNull();
    expect(
      providerReturnTargetOf(AppRoute.Login({ search: { next: "/" } }), "en", signedInUser()),
    ).toBeNull();
    expect(
      providerReturnTargetOf(
        AppRoute.Login({ search: { from: "provider", next: "/" } }),
        "en",
        null,
      ),
    ).toBeNull();
  });

  it("avoids looping back to auth pages when next points to /login", () => {
    const target = providerReturnTargetOf(
      AppRoute.Login({ search: { from: "provider", next: "/login" } }),
      "en",
      signedInUser({ activeWorkspaceId: null, language: "en" }),
    );

    expect(target).not.toBeNull();
    expect(AppRoute.print(target!)).toBe("/");
  });

  it("preserves invitation search parameter on /fr/signup routes", () => {
    const resolved = AppRoute.resolve(`/fr/signup?invitation=${invitation}&from=provider`);

    expect(Option.isSome(resolved)).toBe(true);

    if (Option.isSome(resolved)) {
      const unwrapped = unwrapLocaleRoute(resolved.value.route);

      expect(unwrapped.locale).toBe("fr");
      expect(unwrapped.route._tag).toBe("Signup");
      if (unwrapped.route._tag === "Signup") {
        expect(unwrapped.route.search.invitation).toBe(invitation);
      }
    }
  });
});

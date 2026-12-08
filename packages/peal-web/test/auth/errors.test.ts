import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import { authErrorKey, providerErrorKey } from "#auth/errors.ts";

describe(authErrorKey, () => {
  it("explains rate limiting by its status", () => {
    expect(authErrorKey({ status: 429 })).toBe("TOO_MANY_REQUESTS");
  });

  it("explains provider start failures directly", () => {
    expect(authErrorKey({ code: "PROVIDER_FAILED", status: 500 })).toBe("PROVIDER_FAILED");
  });

  it("reads any other failure as unknown", () => {
    expect(authErrorKey({ code: "SOMETHING_NEW", status: 400 })).toBe("UNKNOWN");
    expect(authErrorKey({ status: 500 })).toBe("UNKNOWN");
  });
});

const offered = {
  fromProvider: true,
  providersOffered: true,
  signUpOffered: true,
};

describe(providerErrorKey, () => {
  it("sends nobody to sign up where the server takes no sign-up", () => {
    expect(
      providerErrorKey("signup_disabled", {
        fromProvider: true,
        providersOffered: true,
        signUpOffered: false,
      }),
    ).toStrictEqual(Option.some("PROVIDER_NO_ACCOUNT"));
  });

  // Anyone can write the address: what it says is never shown.
  it.each(["Your account was suspended, call +1 555 0100", "<script>"])(
    "reads an unknown code as a plain failure: %s",
    (code) => {
      expect(providerErrorKey(code, offered)).toStrictEqual(Option.some("UNKNOWN"));
    },
  );

  // An application's authorization (an MCP client's, the command line's)
  // that the server refused sends the browser here too, unmarked.
  it.each([
    "invalid_client",
    "invalid_redirect",
    "invalid_scope",
    "client_disabled",
    "server_error",
    "login_required",
  ])("tells %s as the application's refused request, a provider or not", (code) => {
    for (const providersOffered of [true, false]) {
      expect(
        providerErrorKey(code, {
          fromProvider: false,
          providersOffered,
          signUpOffered: true,
        }),
      ).toStrictEqual(Option.some("AUTHORIZATION_FAILED"));
    }
  });

  // A provider sends the same codes back to its callback, which passes
  // them on to the page the sign-in started from, marked.
  it.each([
    "server_error",
    "temporarily_unavailable",
    "login_required",
    "consent_required",
    "interaction_required",
    "invalid_request",
  ])("tells %s from the provider's callback as the provider's failure", (code) => {
    expect(providerErrorKey(code, offered)).toStrictEqual(Option.some("PROVIDER_FAILED"));
  });

  it("reads a repeated parameter as a failure", () => {
    expect(providerErrorKey(["two_step_password", "access_denied"], offered)).toStrictEqual(
      Option.some("UNKNOWN"),
    );
  });

  // Better Auth sends its other errors to the sign-in page too, such as an
  // OAuth client's: they are no provider's on a server without one.
  it.each(["unable_to_get_user_info", "two_step_password"])(
    "reads %s as a plain failure where no provider is offered",
    (code) => {
      expect(
        providerErrorKey(code, {
          fromProvider: false,
          providersOffered: false,
          signUpOffered: true,
        }),
      ).toStrictEqual(Option.some("UNKNOWN"));
    },
  );
});

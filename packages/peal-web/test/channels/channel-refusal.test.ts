import { describe, expect, it } from "@effect/vitest";
import { Exit, Option } from "effect";

import { channelsOf, isOff } from "#channels/accounts.ts";
import { channelErrorOf, failureOf } from "#channels/channel-refusal.ts";

describe(channelErrorOf, () => {
  it("words a platform's refusal of a sign-in by its reason", () => {
    expect(channelErrorOf("SignInRefused", "denied")).toBe("denied");
    expect(channelErrorOf("SignInRefused", "credentialsRefused")).toBe(
      "appPasswordRefused"
    );
    expect(channelErrorOf("SignInRefused", "invalidServer")).toBe(
      "invalidInstance"
    );
    expect(channelErrorOf("SignInRefused", "serverNotAllowed")).toBe(
      "instanceNotAllowed"
    );
    expect(channelErrorOf("SignInRefused")).toBe("authorizationFailed");
  });

  it("words the model's and the server's refusals by their tag", () => {
    expect(
      [
        "NotConnectable",
        "InvalidConnectState",
        "LimitReached",
        "PaymentRequired",
        "MissingPermission",
        "Unavailable",
        "ReconnectMismatch",
        "ConnectLimited",
        "SomethingNew",
      ].map((kind) => channelErrorOf(kind))
    ).toStrictEqual([
      "notConfigured",
      "invalidState",
      "planLimit",
      "xPaymentMethod",
      "forbidden",
      "unreachable",
      "accountMismatch",
      "connectLimited",
      "unknown",
    ]);
  });

  it("reads a connect route's refusal by its kind", () => {
    expect(
      failureOf(
        Exit.fail({
          _tag: "RouteRefused",
          kind: "SignInRefused",
          reason: "denied",
        })
      )
    ).toStrictEqual(Option.some("denied"));
  });
});

describe(failureOf, () => {
  it("reads a failed call's refusal, and nothing of a success", () => {
    expect(
      failureOf(Exit.fail({ _tag: "AccountNotFound", accountId: "a" }))
    ).toStrictEqual(Option.some("notFound"));
    expect(failureOf(Exit.die("lost"))).toStrictEqual(Option.some("unknown"));
    expect(failureOf(Exit.succeed(1))).toStrictEqual(Option.none());
  });
});

describe(channelsOf, () => {
  it("turns the roster's accounts into channels, in the roster's order", () => {
    const account = {
      avatarUrl: null,
      displayName: null,
      handle: "@synthetic@social.example",
      label: null,
      login: null,
      platform: "mastodon" as const,
      status: "pending" as const,
    };

    const channels = channelsOf({
      accounts: { second: { ...account, status: "active" }, first: account },
    });

    expect(channels.map(({ id }) => id)).toStrictEqual(["second", "first"]);
    expect(channels.map(isOff)).toStrictEqual([false, true]);
  });
});

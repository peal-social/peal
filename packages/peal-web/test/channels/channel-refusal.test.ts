import { describe, expect, it } from "@effect/vitest";
import { Exit, Option } from "effect";
import { channelsOf, isOff } from "#channels/accounts.ts";
import { channelErrorOf, failureOf } from "#channels/channel-refusal.ts";

describe(channelErrorOf, () => {
  it("reads a connect route's refusal by its kind", () => {
    expect(
      failureOf(
        Exit.fail({
          _tag: "RouteRefused",
          kind: "SignInRefused",
          reason: "denied",
        }),
      ),
    ).toStrictEqual(Option.some("denied"));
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

import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import type { Ability } from "peal-domain-publishing/Rules/Abilities.query";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import {
  abilitiesKey,
  abilityOf,
  liveAbilityOf,
  takesParts,
} from "#posts/abilities.ts";

const mastodon: Ability = {
  comments: false,
  edit: true,
  parts: 24,
  platform: "mastodon",
  remove: true,
  socialAccountId: SocialAccountId.make("channel-mastodon"),
};

const profile: Ability = {
  comments: false,
  edit: false,
  parts: 0,
  platform: "linkedin",
  remove: true,
  socialAccountId: SocialAccountId.make("channel-linkedin"),
};

describe("a channel's abilities", () => {
  it("keys a set of channels whatever their order, each once", () => {
    expect(abilitiesKey("ws", ["b", "a", "b"])).toBe(
      abilitiesKey("ws", ["a", "b"])
    );
  });

  it("offers parts where some follow, and nothing it was not told", () => {
    expect(
      takesParts(abilityOf([mastodon, profile], "channel-mastodon"))
    ).toStrictEqual(Option.some(true));
    expect(
      takesParts(abilityOf([mastodon, profile], "channel-linkedin"))
    ).toStrictEqual(Option.some(false));
    expect(takesParts(abilityOf([mastodon], "channel-other"))).toStrictEqual(
      Option.none()
    );
  });

  it("offers a live post's edit and removal as the platform lets Peal", () => {
    expect(
      liveAbilityOf(abilityOf([profile], "channel-linkedin"))
    ).toStrictEqual(Option.some({ edit: false, unpublish: true }));
  });
});

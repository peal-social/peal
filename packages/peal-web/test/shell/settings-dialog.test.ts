import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import { AppRoute } from "#routes.ts";
import type { AppRouteValue } from "#routes.ts";
import { personalPageAt } from "#shell/navigation.ts";
import {
  personalPageOf,
  settingsDialogAfter,
  settingsDialogOf,
  settingsDialogPropsOf,
} from "#shell/settings-dialog.ts";
import type { SettingsDialogState } from "#shell/settings-dialog.ts";

const workspace = "synthetic-studio";

const at = (path: string): AppRouteValue => Option.getOrThrow(AppRoute.resolve(path)).route;

const posts = at(`/${workspace}/posts`);
const tags = at(`/${workspace}/settings/tags`);
const profile = at(`/${workspace}/settings/account`);
const preferences = at(`/${workspace}/settings/account/preferences`);
const security = at(`/${workspace}/settings/account/security`);
const elsewhere = at(`/other-studio/posts`);

const closed: SettingsDialogState = {
  background: null,
  backgroundIndex: null,
  index: 3,
  page: null,
};

describe("the person's own pages", () => {
  it("are Settings' Personal group, an agent skill's page under Agent included", () => {
    expect(
      [
        "/settings/account",
        "/settings/account/preferences",
        "/settings/account/security",
        "/notifications",
        "/settings/notifications",
        "/settings/agent",
        "/settings/agent/skills/new",
        "/settings/agent/skills/skill-1",
      ].map((path) => personalPageAt(`/${workspace}${path}`, workspace)),
    ).toEqual([
      "account",
      "preferences",
      "accountSecurity",
      "notifications",
      "notificationSettings",
      "agentSettings",
      "agentSettings",
      "agentSettings",
    ]);
  });

  it("leave out the workspace's settings, which stay full pages, and every other page", () => {
    for (const path of ["/settings", "/settings/tags", "/settings/members", "/billing", "/posts"]) {
      expect(personalPageAt(`/${workspace}${path}`, workspace)).toBeNull();
    }

    expect(personalPageOf(at("/"))).toBeNull();
  });
});

describe("the settings dialog's place in history", () => {
  it("opens over the page the person was on, and closes by going back to it", () => {
    const opened = settingsDialogAfter(closed, posts, profile, { action: "push", index: 4 });

    expect(opened).toEqual({ background: posts, backgroundIndex: 3, index: 4, page: profile });
    expect(settingsDialogPropsOf(opened)).toEqual({
      background: posts,
      closesBack: true,
      page: profile,
    });
  });

  it("keeps the page under it when a row changes the page in place", () => {
    const opened = settingsDialogAfter(closed, tags, profile, { action: "push", index: 4 });
    const switched = settingsDialogAfter(opened, profile, security, {
      action: "replace",
      index: 4,
    });

    expect(switched.background).toEqual(tags);
    expect(switched.page).toEqual(security);
    expect(settingsDialogPropsOf(switched).closesBack).toBe(true);
  });

  it("puts the page under it in its entry when a link inside pushed another personal page", () => {
    const opened = settingsDialogAfter(closed, posts, profile, { action: "push", index: 4 });
    const deeper = settingsDialogAfter(opened, profile, preferences, { action: "push", index: 5 });

    expect(deeper.background).toEqual(posts);
    expect(settingsDialogPropsOf(deeper).closesBack).toBe(false);
  });

  it("opens over Home for an address opened directly, which closing replaces", () => {
    const direct = settingsDialogOf(preferences);

    expect(direct).toEqual({
      background: null,
      backgroundIndex: null,
      index: null,
      page: preferences,
    });
    expect(settingsDialogPropsOf(direct).closesBack).toBe(false);
    expect(settingsDialogOf(posts).page).toBeNull();
  });

  it("opens over Home when it comes from another workspace or a replace", () => {
    expect(
      settingsDialogAfter(closed, elsewhere, profile, { action: "push", index: 4 }).background,
    ).toBeNull();
    expect(
      settingsDialogAfter(closed, posts, profile, { action: "replace", index: 3 }).background,
    ).toBeNull();
  });

  it("opens again over the page under it when Forward comes back to it", () => {
    const opened = settingsDialogAfter(closed, posts, profile, { action: "push", index: 4 });
    const back = settingsDialogAfter(opened, profile, posts, { action: "pop", index: 3 });
    const forward = settingsDialogAfter(back, posts, profile, { action: "pop", index: 4 });

    expect(back.background).toBeNull();
    // The page stays for the dialog's fade.
    expect(back.page).toEqual(profile);
    expect(settingsDialogPropsOf(forward)).toEqual({
      background: posts,
      closesBack: true,
      page: profile,
    });
  });
});

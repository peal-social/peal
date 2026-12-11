import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import { AppRoute } from "#routes.ts";
import type { AppRouteValue } from "#routes.ts";
import { personalPageAt } from "#shell/navigation.ts";
import {
  personalPageOf,
  settingsDialogAfter,
  settingsDialogOf,
  settingsDialogOnly,
  settingsDialogPropsOf,
  settingsDialogSeeded,
} from "#shell/settings-dialog.ts";
import type { SettingsDialogState } from "#shell/settings-dialog.ts";

const workspace = "synthetic-studio";

const at = (path: string): AppRouteValue => Option.getOrThrow(AppRoute.resolve(path)).route;

const posts = at(`/${workspace}/posts`);
const tags = at(`/${workspace}/settings/tags`);
const profile = at(`/${workspace}/settings/account`);
const preferences = at(`/${workspace}/settings/account/preferences`);
const security = at(`/${workspace}/settings/account/security`);
const notifications = at(`/${workspace}/notifications`);
const post = at(`/${workspace}/posts/post-1`);
const channels = at(`/${workspace}/channels`);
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

  it("opens again over the page under it when Back, then Forward, come back to it", () => {
    const opened = settingsDialogAfter(closed, posts, profile, { action: "push", index: 4 });
    const back = settingsDialogAfter(opened, profile, posts, { action: "pop", index: 3 });
    const forward = settingsDialogAfter(back, posts, profile, { action: "pop", index: 4 });

    // The page shown stays for the dialog's fade.
    expect(back.page).toEqual(profile);
    expect(settingsDialogPropsOf(forward)).toEqual({
      background: posts,
      closesBack: true,
      page: profile,
    });
    expect(
      settingsDialogPropsOf(
        settingsDialogAfter(forward, profile, posts, { action: "pop", index: 3 }),
      ).page,
    ).toEqual(profile);
  });

  it("opens over the page it opened over when Back comes to it from a later page", () => {
    // Posts, then Notifications in the dialog, then a post from the list.
    const opened = settingsDialogAfter(closed, posts, notifications, {
      action: "push",
      index: 4,
    });
    const onPost = settingsDialogAfter(opened, notifications, post, { action: "push", index: 5 });
    const back = settingsDialogAfter(onPost, post, notifications, { action: "pop", index: 4 });

    // Over Posts, not the post: closing goes back to Posts, one entry.
    expect(settingsDialogPropsOf(back)).toEqual({
      background: posts,
      closesBack: true,
      page: notifications,
    });
  });

  it("opens over Home when Back jumps to the dialog's entry over other entries, and closing replaces", () => {
    const opened = settingsDialogAfter(closed, posts, profile, { action: "push", index: 4 });
    const later = settingsDialogAfter(opened, profile, channels, { action: "push", index: 5 });
    const further = settingsDialogAfter(later, channels, post, { action: "push", index: 6 });
    // A jump of several entries back lands on an older personal entry.
    const jumped = settingsDialogAfter(further, post, security, { action: "pop", index: 2 });

    expect(settingsDialogPropsOf(jumped)).toEqual({
      background: null,
      closesBack: false,
      page: security,
    });
  });

  it("forgets the page under it once a push writes over the dialog's entry", () => {
    const opened = settingsDialogAfter(closed, posts, profile, { action: "push", index: 4 });
    const back = settingsDialogAfter(opened, profile, posts, { action: "pop", index: 3 });
    const elsewhereNow = settingsDialogAfter(back, posts, channels, { action: "push", index: 4 });

    expect(elsewhereNow.background).toBeNull();
    // A replace of the page under it follows it.
    const filtered = at(`/${workspace}/posts?tab=drafts`);
    const replaced = settingsDialogAfter(back, posts, filtered, { action: "replace", index: 3 });

    expect(replaced.background).toEqual(filtered);
  });

  it("finds the page under it after a reload, Forward from the entry right before it", () => {
    // A reload on Posts at entry 3: the app starts there, with its entry.
    const reloaded = settingsDialogSeeded(settingsDialogOf(posts), 3);
    const forward = settingsDialogAfter(reloaded, posts, profile, { action: "pop", index: 4 });

    expect(reloaded.index).toBe(3);
    expect(settingsDialogSeeded(reloaded, 7).index).toBe(3);
    expect(settingsDialogPropsOf(forward)).toEqual({
      background: posts,
      closesBack: true,
      page: profile,
    });
  });
});

describe("a page transition", () => {
  it("isn't drawn when only the dialog opens, switches or closes", () => {
    const opened = settingsDialogAfter(closed, posts, profile, { action: "push", index: 4 });
    const switched = settingsDialogAfter(opened, profile, security, {
      action: "replace",
      index: 4,
    });
    const shut = settingsDialogAfter(switched, security, posts, { action: "pop", index: 3 });

    expect(settingsDialogOnly(closed, opened, posts, profile)).toBe(true);
    expect(settingsDialogOnly(opened, switched, profile, security)).toBe(true);
    expect(settingsDialogOnly(switched, shut, security, posts)).toBe(true);
  });

  it("is drawn when the page under it changes, or no personal page is involved", () => {
    const direct = settingsDialogOf(profile);
    const toChannels = settingsDialogAfter(direct, profile, channels, {
      action: "replace",
      index: 3,
    });

    // Opened over Home, it closes onto Channels: the page under it changes.
    expect(settingsDialogOnly(direct, toChannels, profile, channels)).toBe(false);
    expect(settingsDialogOnly(closed, closed, posts, channels)).toBe(false);
  });
});

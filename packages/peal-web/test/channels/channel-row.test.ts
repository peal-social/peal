import { describe, expect, it } from "@effect/vitest";
import type { Channel } from "#channels/accounts.ts";
import {
  channelRowMenuItems,
  channelStatusOf,
  focusAfterDisconnect,
  reconnectHrefOf,
} from "#channels/channel-row.ts";
import { createTranslator } from "#i18n/translator.ts";

const tr = createTranslator("en");

const channel = (overrides: Partial<Channel>): Channel => ({
  avatarUrl: null,
  displayName: null,
  handle: "@synthetic@social.example",
  id: "00000000-0000-7000-8000-000000000001",
  label: null,
  login: null,
  platform: "mastodon",
  status: "active",
  ...overrides,
});

const valuesOf = (items: ReturnType<typeof channelRowMenuItems>) =>
  items.map((item) => ({
    destructive: item.destructive === true,
    disabled: item.disabled === true,
    separatorBefore: item.separatorBefore === true,
    value: item.value,
  }));

describe(channelRowMenuItems, () => {
  it("offers Reconnect, Rename, Turn off, then Disconnect after a separator on a channel that is on", () => {
    expect(valuesOf(channelRowMenuItems(tr, channel({})))).toStrictEqual([
      { destructive: false, disabled: false, separatorBefore: false, value: "reconnect" },
      { destructive: false, disabled: false, separatorBefore: false, value: "rename" },
      { destructive: false, disabled: false, separatorBefore: false, value: "turnOff" },
      { destructive: true, disabled: false, separatorBefore: true, value: "disconnect" },
    ]);
  });

  it("offers Turn on in Turn off's place on a channel that is off", () => {
    expect(
      channelRowMenuItems(tr, channel({ status: "disabled" })).map((item) => item.value),
    ).toStrictEqual(["reconnect", "rename", "turnOn", "disconnect"]);
  });

  it("offers no Reconnect on a channel waiting for room, and disables the rest", () => {
    expect(valuesOf(channelRowMenuItems(tr, channel({ status: "pending" })))).toStrictEqual([
      { destructive: false, disabled: true, separatorBefore: false, value: "rename" },
      { destructive: false, disabled: true, separatorBefore: false, value: "turnOff" },
      { destructive: true, disabled: true, separatorBefore: true, value: "disconnect" },
    ]);
  });
});

describe(channelStatusOf, () => {
  it("reads a turned-off channel as off even when its token was refused meanwhile", () => {
    expect(channelStatusOf({ reconnectNeeded: true, status: "disabled" })).toStrictEqual({
      key: "disabled",
      tone: "neutral",
    });
  });

  it("reads a refused token as to reconnect, by its status or its flag", () => {
    expect(channelStatusOf({ status: "reconnectNeeded" }).key).toBe("refreshNeeded");
    expect(channelStatusOf({ reconnectNeeded: true, status: "active" }).key).toBe("refreshNeeded");
  });

  it("reads a waiting channel as waiting, and a healthy one as connected", () => {
    expect(channelStatusOf({ status: "pending" })).toStrictEqual({
      key: "pending",
      tone: "warning",
    });
    expect(channelStatusOf({ status: "active" })).toStrictEqual({ key: "active", tone: "success" });
  });
});

describe(reconnectHrefOf, () => {
  it("opens the platform's sign-in naming the account, in the page's language", () => {
    const target = channel({ id: "sa_1", platform: "wordpressCom" });

    expect(reconnectHrefOf(target, "ws_1", "en")).toBe(
      "/ws_1/channels/new/wordpressCom?reconnect=sa_1",
    );
    expect(reconnectHrefOf(target, "ws_1", "fr")).toBe(
      "/fr/ws_1/channels/new/wordpressCom?reconnect=sa_1",
    );
  });
});

describe(focusAfterDisconnect, () => {
  const drawn = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("moves focus to the next row, or the one before the last", () => {
    expect(focusAfterDisconnect(drawn, "a")).toBe("b");
    expect(focusAfterDisconnect(drawn, "b")).toBe("c");
    expect(focusAfterDisconnect(drawn, "c")).toBe("b");
  });

  it("leaves no row to focus when the last one goes, or the channel isn't shown", () => {
    expect(focusAfterDisconnect([{ id: "a" }], "a")).toBeNull();
    expect(focusAfterDisconnect(drawn, "z")).toBeNull();
  });
});

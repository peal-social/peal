import { describe, expect, it } from "@effect/vitest";

import {
  conversationIdOf,
  conversationSegmentOf,
  threadIdOf,
  threadSegmentOf,
  defaultInbox,
  inboxQueryOf,
  inboxStateOf,
  inboxStateOfParams,
  knownThreadFilter,
  threadsInput,
  withInboxQuery,
} from "#inbox/inbox-query.ts";
import type { PageQuery } from "#inbox/inbox-query.ts";

const stateOf = (query: string) => inboxStateOf(new URLSearchParams(query));

const back = (params: PageQuery) =>
  withInboxQuery("/w/inbox", inboxStateOfParams(params));

describe(inboxStateOf, () => {
  it("reads the tab and the comments' filters, and the default from what it does not know", () => {
    expect([
      stateOf("view=reviews&status=waiting&channel=c1"),
      stateOf("view=later&status=all&channel="),
    ]).toStrictEqual([
      { filter: { channelId: "c1", unanswered: true }, view: "reviews" },
      defaultInbox,
    ]);
  });
});

describe(inboxStateOfParams, () => {
  it("reads a page's search params, so an item's way back keeps the list", () => {
    expect([
      back({ channel: "c1", cursor: "x", status: "waiting", view: "reviews" }),
      back({ view: "messages" }),
      back({ channel: undefined }),
      back({ status: ["waiting", "all"], view: "reviews" }),
    ]).toStrictEqual([
      "/w/inbox?view=reviews&status=waiting&channel=c1",
      "/w/inbox?view=messages",
      "/w/inbox",
      "/w/inbox?view=reviews&status=waiting",
    ]);
  });
});

describe(inboxQueryOf, () => {
  it("leaves the defaults out, and reads back what it writes", () => {
    const state = {
      filter: { channelId: "c1", unanswered: true },
      view: "messages",
    } as const;

    const written = inboxQueryOf(state);

    expect([
      written,
      inboxQueryOf(defaultInbox),
      stateOf(written),
      withInboxQuery("/w/inbox/t1", state),
      withInboxQuery("/w/inbox/t1", defaultInbox),
    ]).toStrictEqual([
      "view=messages&status=waiting&channel=c1",
      "",
      state,
      "/w/inbox/t1?view=messages&status=waiting&channel=c1",
      "/w/inbox/t1",
    ]);
  });
});

describe(withInboxQuery, () => {
  it("keeps the list's query beside an item's own, such as a conversation's older page", () => {
    const state = {
      filter: { channelId: "c1", unanswered: true },
      view: "messages",
    } as const;

    expect([
      withInboxQuery("/w/inbox/messages/m1", state, { cursor: "a b&c" }),
      withInboxQuery("/w/inbox/messages/m1", defaultInbox, { cursor: "x" }),
      withInboxQuery("/w/inbox/messages/m1", state, {}),
    ]).toStrictEqual([
      "/w/inbox/messages/m1?view=messages&status=waiting&channel=c1&cursor=a+b%26c",
      "/w/inbox/messages/m1?cursor=x",
      "/w/inbox/messages/m1?view=messages&status=waiting&channel=c1",
    ]);
  });
});

describe(knownThreadFilter, () => {
  it("drops a channel the inbox does not read, and keeps the status", () => {
    expect([
      knownThreadFilter({ channelId: "gone", unanswered: true }, ["c1"]),
      knownThreadFilter({ channelId: "c1", unanswered: false }, ["c1"]),
    ]).toStrictEqual([
      { channelId: null, unanswered: true },
      { channelId: "c1", unanswered: false },
    ]);
  });
});

describe(threadsInput, () => {
  it("asks the model for the account chosen, and those waiting when asked", () => {
    expect([
      threadsInput({ channelId: null, unanswered: false }),
      threadsInput({ channelId: "c1", unanswered: false }),
      threadsInput({ channelId: null, unanswered: true }),
      threadsInput({ channelId: "c1", unanswered: true }),
    ]).toStrictEqual([
      {},
      { socialAccountId: "c1" },
      { waiting: true },
      { socialAccountId: "c1", waiting: true },
    ]);
  });
});

describe(conversationSegmentOf, () => {
  it("carries a conversation's id, slash included, in one path segment and back", () => {
    const id = "00000000-0000-7000-8000-0000000000c1/conversation 1";
    const segment = conversationSegmentOf(id);

    expect([
      /^[\w-]+$/u.test(segment),
      conversationIdOf(segment),
      conversationIdOf("not base64url!"),
    ]).toStrictEqual([true, id, "not base64url!"]);
  });
});

describe(threadSegmentOf, () => {
  it("carries a thread's id, its post's target with a slash, in one path segment and back", () => {
    const id =
      "00000000-0000-7000-8000-0000000000a1/acc_00000000000000000000000000000001";

    const segment = threadSegmentOf(id);

    expect([/^[\w-]+$/u.test(segment), threadIdOf(segment)]).toStrictEqual([
      true,
      id,
    ]);
  });
});

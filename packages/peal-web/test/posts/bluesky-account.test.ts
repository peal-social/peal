import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";

import {
  blueskyLimits,
  gatesNeedingReconnect,
} from "#posts/bluesky-account.ts";
import { initialValues } from "#posts/target-options.ts";

// A channel connected before Peal asked for the gates' scopes: it may
// write posts, nothing else.
const ungated = Option.some(["atproto", "repo:app.bsky.feed.post"]);

// What the account must be reconnected to set, from its scopes.
const reconnectOf = (scopes: Option.Option<readonly string[]>) =>
  scopes.pipe(Option.map((granted) => gatesNeedingReconnect(granted)));

describe(blueskyLimits, () => {
  it("closes the gates on a channel that cannot set them, saying to reconnect it", () => {
    const limits = blueskyLimits(
      reconnectOf(ungated),
      initialValues("bluesky")
    );

    expect([
      ...(limits.get("replies")?.closedChoices?.entries() ?? []),
    ]).toStrictEqual([
      ["nobody", "bluesky.gatesNeedReconnect"],
      ["limited", "bluesky.gatesNeedReconnect"],
    ]);
    expect(limits.get("disableQuotes")?.locked).toBe(
      "bluesky.gatesNeedReconnect"
    );
    expect(limits.has("languages")).toBeFalsy();
  });

  it("keeps a gate the post holds, to be seen and taken off", () => {
    const limits = blueskyLimits(reconnectOf(ungated), {
      ...initialValues("bluesky"),
      disableQuotes: true,
      replies: "nobody",
    });

    expect([
      ...(limits.get("replies")?.closedChoices?.keys() ?? []),
    ]).toStrictEqual(["limited"]);
    expect(limits.get("disableQuotes")).toStrictEqual({
      note: "bluesky.gatesNeedReconnect",
    });
  });

  it("offers every gate where the channel holds the scopes, or nothing says", () => {
    const granted = Option.some([
      "atproto",
      "repo:app.bsky.feed.threadgate?action=create",
      "repo:app.bsky.feed.postgate?action=create",
    ]);

    expect(
      blueskyLimits(reconnectOf(granted), initialValues("bluesky")).size
    ).toBe(0);
    expect(blueskyLimits(Option.none(), initialValues("bluesky")).size).toBe(0);
  });
});

describe(gatesNeedingReconnect, () => {
  it("reads the scopes as the atproto permission spec writes them", () => {
    expect(gatesNeedingReconnect(["transition:generic"])).toStrictEqual([]);
    expect(
      gatesNeedingReconnect(["repo?collection=*&action=create"])
    ).toStrictEqual([]);
    expect(
      gatesNeedingReconnect([
        "repo?collection=app.bsky.feed.threadgate&collection=app.bsky.feed.postgate",
      ])
    ).toStrictEqual([]);
    // Updates only: no new gate.
    expect(
      gatesNeedingReconnect(["repo:app.bsky.feed.postgate?action=update"])
    ).toStrictEqual(["disableQuotes", "replies"]);
    expect(
      gatesNeedingReconnect(["repo:app.bsky.feed.threadgate"])
    ).toStrictEqual(["disableQuotes"]);
  });
});

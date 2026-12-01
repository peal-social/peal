import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { closingOf } from "#account/closure.ts";

const at = DateTime.makeUnsafe("2026-12-01T10:00:00Z");

describe(closingOf, () => {
  it("names the workspaces a refused closing names, by the person's names, else by id", () => {
    expect(
      closingOf(
        {
          _tag: "Refused",
          at,
          reason: "lastOwner",
          workspaceIds: [
            WorkspaceId.make("ws_nord"),
            WorkspaceId.make("ws_gone"),
          ],
        },
        { ws_nord: "Studio Nord" }
      )
    ).toStrictEqual(
      Option.some({
        _tag: "Held",
        workspaces: [
          { name: "Studio Nord", workspaceId: "ws_nord" },
          { name: "ws_gone", workspaceId: "ws_gone" },
        ],
      })
    );
  });

  it("takes a closing under way or done as closing", () => {
    expect(closingOf({ _tag: "Closing", since: at }, {})).toStrictEqual(
      Option.some({ _tag: "Closing" })
    );
    expect(closingOf({ _tag: "Closed", at }, {})).toStrictEqual(
      Option.some({ _tag: "Closing" })
    );
  });

  it("says nothing yet while the model has not taken it up", () => {
    expect(closingOf(null, {})).toStrictEqual(Option.none());
    expect(closingOf({ _tag: "Open" }, {})).toStrictEqual(Option.none());
  });
});

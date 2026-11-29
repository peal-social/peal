import { assert, describe, it } from "@effect/vitest";
import { listing } from "../src/PealMcp.ts";

describe("the MCP tools", () => {
  it("are what an agent needs of each domain, and nothing of the staff's or the server's", () => {
    const tools = listing();
    assert.deepStrictEqual(
      tools.map((tool) => tool.name).sort(),
      [
        "activity_ActivityList_ask",
        "shortlinks_ChooseShortLinkDefault_send",
        "shortlinks_ShortLinkClicks_get",
        "shortlinks_ShortLinkDefault_get",
        "shortlinks_ShortLinkReport_ask",
      ],
    );
  });

  it("mark the command as a change and the reads as read-only", () => {
    const byName = new Map(listing().map((tool) => [tool.name, tool.annotations]));
    assert.deepInclude(byName.get("shortlinks_ChooseShortLinkDefault_send"), { readOnlyHint: false, destructiveHint: true });
    assert.deepInclude(byName.get("activity_ActivityList_ask"), { readOnlyHint: true, idempotentHint: true });
  });

  it("describe each call in the model's own words", () => {
    const activity = listing().find((tool) => tool.name === "activity_ActivityList_ask");
    assert.include(activity?.description ?? "", "Needs activity:read");
  });
});

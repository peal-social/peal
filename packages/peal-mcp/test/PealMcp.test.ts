import { assert, describe, it } from "@effect/vitest";
import { listing } from "../src/PealMcp.ts";

describe("the MCP tools", () => {
  it("are what an agent needs of each domain, and nothing of the staff's or the server's", () => {
    const tools = listing();
    assert.deepStrictEqual(
      tools.map((tool) => tool.name).sort(),
      [
        "audit-logs_List_ask",
        "shortlinks_ChooseDefault_send",
        "shortlinks_Clicks_get",
        "shortlinks_Default_get",
        "shortlinks_Report_ask",
      ],
    );
  });

  it("mark the command as a change and the reads as read-only", () => {
    const byName = new Map(listing().map((tool) => [tool.name, tool.annotations]));
    assert.deepInclude(byName.get("shortlinks_ChooseDefault_send"), { readOnlyHint: false, destructiveHint: true });
    assert.deepInclude(byName.get("audit-logs_List_ask"), { readOnlyHint: true, idempotentHint: true });
  });

  it("describe each call in the model's own words", () => {
    const auditLogs = listing().find((tool) => tool.name === "audit-logs_List_ask");
    assert.include(auditLogs?.description ?? "", "Needs audit-logs:read");
  });
});

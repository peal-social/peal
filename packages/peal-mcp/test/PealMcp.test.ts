import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { assert, describe, it } from "@effect/vitest";
import {
  detectProvider,
  isToolAllowedForProvider,
  listing,
  mcpProviders,
  providerPolicies,
  toolMeta,
} from "../src/PealMcp.ts";

describe("the MCP tools", () => {
  it("expose only safe tools and exclude AI media generation, person-only, delete, and ad-spend/webhook creation", () => {
    const tools = listing();
    const names = tools.map((tool) => tool.name);

    assert.include(names, "workspace_Current_get");
    assert.include(names, "social-accounts_Roster_get");
    assert.include(names, "publishing_CreatePost_send");
    assert.include(names, "publishing_SendPost_send");
    assert.include(names, "publishing_Validation_ask");
    assert.include(names, "analytics_Summary_ask");

    // Prohibited / broken tools must never be registered on the MCP server.
    for (const forbidden of [
      "assistant_Providers_get",
      "assistant_Progress_get",
      "inbox_ReplyToReview_send",
      "inbox_ModerateComment_send",
      "automations_CreateAutomation_send",
      "automations_UpdateAutomation_send",
      "automations_ActivateAutomation_send",
      "automations_CreateSequence_send",
      "automations_UpdateSequence_send",
      "automations_ActivateSequence_send",
      "automations_EnrollContact_send",
      "automations_UnenrollContact_send",
      "automations_CreateWorkflow_send",
      "automations_UpdateWorkflow_send",
      "automations_ActivateWorkflow_send",
      "automations_RestoreWorkflowVersion_send",
      "automations_CreateAdRule_send",
      "automations_UpdateAdRule_send",
      "automations_ActivateAdRule_send",
    ]) {
      assert.notInclude(names, forbidden, `${forbidden} must not be exposed via MCP`);
    }

    // Every registered tool must have an explicit ToolMeta entry and vice versa.
    const byName = (a: string, b: string) => a.localeCompare(b);
    assert.deepStrictEqual([...names].toSorted(byName), Object.keys(toolMeta).toSorted(byName));
  });

  it("give every tool a human-readable title, accurate annotations, and clean compact JSON Schemas", () => {
    const tools = listing();
    for (const tool of tools) {
      assert.isTrue(tool.name.length <= 64, `${tool.name} exceeds 64 chars`);
      assert.match(tool.name, /^[A-Za-z0-9_-]+$/u, `${tool.name} has invalid characters`);
      assert.isString(tool.title, `${tool.name} must have a top-level title`);
      assert.isTrue((tool.title ?? "").trim().length > 0, `${tool.name} title must be non-empty`);
      assert.strictEqual(
        tool.annotations.title,
        tool.title,
        `${tool.name} annotation title mismatch`,
      );
      assert.isBoolean(tool.annotations.readOnlyHint);
      assert.isBoolean(tool.annotations.destructiveHint);
      assert.isBoolean(tool.annotations.idempotentHint);
      assert.isBoolean(tool.annotations.openWorldHint);
      assert.isTrue(
        (tool.description ?? "").trim().length > 0,
        `${tool.name} must have description`,
      );

      const input = tool.inputSchema as Record<string, unknown>;
      assert.strictEqual(input["type"], "object", `${tool.name} inputSchema must be object`);
      assert.isObject(input["properties"], `${tool.name} inputSchema must include properties`);
      const inputJson = JSON.stringify(tool.inputSchema);
      assert.notInclude(inputJson, '"$ref"', `${tool.name} inputSchema must not contain $ref`);
      assert.notInclude(inputJson, '"$defs"', `${tool.name} inputSchema must not contain $defs`);
      assert.notInclude(inputJson, '"not"', `${tool.name} inputSchema must not contain not`);
      assert.notInclude(
        inputJson.replace('"properties":{}', '"properties":{"_empty":true}'),
        "{}",
        `${tool.name} inputSchema must not contain empty {}`,
      );
      assert.notInclude(
        inputJson,
        '"Infinity"',
        `${tool.name} inputSchema must not contain Infinity`,
      );
      assert.notInclude(inputJson, '"atLeast"', `${tool.name} must strip internal atLeast`);
      assert.notInclude(inputJson, '"consistency"', `${tool.name} must strip internal consistency`);
      assert.notInclude(inputJson, '"where"', `${tool.name} must strip internal where`);
    }

    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    // Closed-workspace reads must have openWorldHint: false.
    assert.deepInclude(byName.get("social-accounts_Roster_get")?.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    // Live platform lookup must have openWorldHint: true.
    assert.deepInclude(byName.get("publishing_Lookup_ask")?.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    // Draft creation is additive and closed-workspace (not destructive, not open-world).
    assert.deepInclude(byName.get("publishing_CreatePost_send")?.annotations, {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    // Publishing out to social platforms is destructive and open-world.
    assert.deepInclude(byName.get("publishing_SendPost_send")?.annotations, {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it("enforce per-provider tool budgets and regulatory exclusions", () => {
    for (const provider of mcpProviders) {
      const visible = listing(provider);
      assert.isAtMost(
        visible.length,
        providerPolicies[provider].maxTools,
        `${provider} exceeds maxTools budget`,
      );
    }

    // Claude, OpenAI, Cursor, and default stay <= 40 tools and hide ads/automations/billing/webhooks.
    for (const strict of ["default", "claude", "openai", "cursor"] as const) {
      const visible = listing(strict);
      assert.isAtMost(visible.length, 40, `${strict} must stay <= 40 tools`);
      const visibleNames = new Set(visible.map((tool) => tool.name));
      assert.isTrue(visibleNames.has("workspace_Current_get"));
      assert.isTrue(visibleNames.has("social-accounts_Roster_get"));
      assert.isTrue(visibleNames.has("publishing_CreatePost_send"));
      assert.isTrue(visibleNames.has("publishing_Validation_ask"));
      assert.isTrue(visibleNames.has("publishing_List_ask"));
      assert.isTrue(visibleNames.has("analytics_Summary_ask"));
      assert.isFalse(isToolAllowedForProvider(strict, "ads_PauseBoost_send"));
      assert.isFalse(isToolAllowedForProvider(strict, "billing_Standing_get"));
      assert.isFalse(isToolAllowedForProvider(strict, "webhooks_SendTest_send"));
      assert.isFalse(isToolAllowedForProvider(strict, "automations_PauseAdRule_send"));
    }

    // Full / Hermes / OpenClaw profiles expose extended safe tools.
    assert.isTrue(isToolAllowedForProvider("full", "ads_PauseBoost_send"));
    assert.isTrue(isToolAllowedForProvider("full", "audit-logs_List_ask"));
    assert.isTrue(isToolAllowedForProvider("full", "short-links_ChooseDefault_send"));
    assert.isTrue(isToolAllowedForProvider("hermes", "blogs_CreateArticle_send"));
  });

  it("detects providers from query param, header, clientInfo, and user-agent", () => {
    assert.strictEqual(detectProvider({ url: "/api/mcp?provider=full" }), "full");
    assert.strictEqual(detectProvider({ headers: { "x-peal-mcp-provider": "claude" } }), "claude");
    assert.strictEqual(detectProvider({ clientName: "Claude Desktop" }), "claude");
    assert.strictEqual(detectProvider({ clientName: "ChatGPT" }), "openai");
    assert.strictEqual(detectProvider({ clientName: "codex-cli" }), "openai");
    assert.strictEqual(detectProvider({ clientName: "Cursor" }), "cursor");
    assert.strictEqual(detectProvider({ headers: { "user-agent": "Hermes-Agent/1.0" } }), "hermes");
    assert.strictEqual(
      detectProvider({ url: "/api/mcp?provider=hermes", clientName: "mcp" }),
      "hermes",
    );
    assert.strictEqual(
      detectProvider({ url: "/api/mcp?provider=openclaw", clientName: "mcporter" }),
      "openclaw",
    );
    assert.strictEqual(detectProvider({}), "default");
  });

  it("keeps out/tools.json in sync with listing() and never imports StaffApi, InternalApi, or peal-domain-agent", () => {
    const generatedPath = path.join(import.meta.dirname, "../out/tools.json");
    const generated = JSON.parse(readFileSync(generatedPath, "utf8")) as ReadonlyArray<{
      name: string;
    }>;
    assert.deepStrictEqual(
      generated.map((t) => t.name),
      listing().map((t) => t.name),
      "out/tools.json is stale — run `bun nx run peal-mcp:generate`",
    );

    const srcDir = path.join(import.meta.dirname, "../src");
    const walk = (dir: string): ReadonlyArray<string> =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(full);
        return entry.name.endsWith(".ts") ? [full] : [];
      });

    for (const file of walk(srcDir)) {
      const source = readFileSync(file, "utf8");
      assert.notMatch(
        source,
        /\b(?:StaffApi|InternalApi|peal-domain-agent|peal-domain-assistant)\b/u,
        file,
      );
    }
  });
});

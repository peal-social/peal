// Markdown table builders for single-source reference pages (error codes,
// webhook events, CLI commands, and MCP tools).
import { escapeTableCell, generatedHeader, groupBy } from "./cli-utils.ts";
import { webhookEventPath } from "./overlays.ts";
import {
  collectCliCommands,
  collectErrorCodes,
} from "./references-cli-errors.ts";
import type { CliCommandDoc } from "./references-cli-errors.ts";
import {
  collectMcpProviderPolicies,
  collectMcpTools,
} from "./references-mcp.ts";
import type { McpProviderSummary, McpToolRecord } from "./references-mcp.ts";
import { collectWebhookEvents } from "./references-webhooks.ts";

export const buildErrorCodesReference = (): string => {
  const { count, entries } = collectErrorCodes();
  const intro = `Complete catalog of all ${count} error codes returned by the public API, sorted by code.`;

  const rows = entries.map(
    (entry) =>
      `| \`${entry.code}\` | ${entry.status} | \`${entry.tag}\` | ${escapeTableCell(entry.message)} |`
  );

  return [
    generatedHeader("peal-contract/src/ErrorCatalogue.ts"),
    "",
    intro,
    "",
    "| Code | Status | Tag | Meaning |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
};

export const buildWebhookEventsReference = (): string => {
  const events = collectWebhookEvents();
  const emittedCount = events.filter((event) => event.emitted).length;
  const intro = `Catalog of all ${events.length} webhook event types (${emittedCount} actively emitted by the server). Every event payload also includes \`workspaceId\`.`;

  const rows = events.map((event) => {
    const statusLabel = event.emitted ? "Live" : "Reserved";

    const fieldList =
      event.fields.length === 0
        ? "—"
        : event.fields.map((field) => `\`${field}\``).join(", ");

    return `| [\`${event.type}\`](${webhookEventPath(event.type)}) | ${statusLabel} | ${fieldList} | ${escapeTableCell(event.description)} |`;
  });

  return [
    generatedHeader(
      "peal-contract/src/WebhooksGroup.ts + peal-domain/shared/src/WebhookEvents.ts + peal-server emitters"
    ),
    "",
    intro,
    "",
    "| Event | Status | `data` fields | Description |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
};

const formatCliFlagsCell = (flags: CliCommandDoc["flags"]): string => {
  if (flags.length === 0) {
    return "—";
  }

  const shown = flags
    .slice(0, 6)
    .map((entry) => `\`${entry.flag.split(/\s+/u)[0] ?? entry.flag}\``)
    .join(", ");

  return flags.length > 6 ? `${shown}, +${flags.length - 6}` : shown;
};

export const buildCliReference = (): string => {
  const commands = collectCliCommands();
  const topLevel = commands.find((cmd) => cmd.command === "peal");

  const leafCommands = commands.filter(
    (cmd) => cmd.command !== "peal" && cmd.subcommands.length === 0
  );

  const grouped = groupBy(leafCommands, (cmd) => cmd.group);

  const lines: string[] = [
    generatedHeader("packages/peal-cli/out/help.txt"),
    "",
    `Complete \`peal\` CLI reference: ${topLevel?.subcommands.length ?? grouped.size} command groups and ${leafCommands.length} commands.`,
    "",
  ];

  if (topLevel !== undefined && topLevel.subcommands.length > 0) {
    lines.push(
      "## Command groups [#cli-groups]",
      "",
      "| Group | Description |",
      "| --- | --- |",
      ...topLevel.subcommands.map(
        (sub) =>
          `| \`peal ${sub.name}\` | ${escapeTableCell(sub.description)} |`
      ),
      ""
    );
  }

  for (const [group, items] of grouped) {
    lines.push(
      `## \`peal ${group}\` [#cli-${group}]`,
      "",
      "| Command | Key flags | Description |",
      "| --- | --- | --- |",
      ...items.map(
        (item) =>
          `| \`${item.command}\` | ${formatCliFlagsCell(item.flags)} | ${escapeTableCell(item.description)} |`
      ),
      ""
    );
  }

  return lines.join("\n");
};

const toolModeLabel = (tool: McpToolRecord): string => {
  if (tool.readOnly) {
    return "Read-only";
  }

  return tool.destructive ? "Destructive" : "Write";
};

const formatPolicyRow = (policy: McpProviderSummary): string => {
  const denied =
    policy.denyCategories.length === 0
      ? "—"
      : policy.denyCategories.map((cat) => `\`${cat}\``).join(", ");

  const tiers = policy.allowTiers.map((tier) => `\`${tier}\``).join(", ");

  return `| \`${policy.provider}\` | ${tiers} | ${policy.maxTools} | ${denied} |`;
};

export const buildMcpToolsReference = (): string => {
  const tools = collectMcpTools();
  const policies = collectMcpProviderPolicies();
  const coreCount = tools.filter((tool) => tool.tier === "core").length;
  const grouped = groupBy(tools, (tool) => tool.category);

  const lines: string[] = [
    generatedHeader("packages/peal-mcp/out/tools.json + ProviderPolicy.ts"),
    "",
    `The MCP server exposes ${tools.length} safe tools in total (${coreCount} \`core\` tools in the strict directory profile, plus \`extended\` tools on \`?provider=full\`).`,
    "",
    "## Client visibility profiles [#mcp-profiles]",
    "",
    "| Profile (`?provider=`) | Tiers | Tool cap | Hidden categories |",
    "| --- | --- | --- | --- |",
    ...policies.map(formatPolicyRow),
    "",
  ];

  for (const [category, items] of grouped) {
    lines.push(
      `## \`${category}\` [#mcp-${category}]`,
      "",
      "| Tool | Tier | Mode | Description |",
      "| --- | --- | --- | --- |",
      ...items.map(
        (tool) =>
          `| \`${tool.name}\` | \`${tool.tier}\` | ${toolModeLabel(tool)} | ${escapeTableCell(tool.description)} |`
      ),
      ""
    );
  }

  return lines.join("\n");
};

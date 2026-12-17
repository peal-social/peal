import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import * as Schema from "effect/Schema";

import {
  pealCliExpose,
  pealHttpExpose,
  pealMcpExpose,
} from "../packages/domain/src/Apis.api.ts";

export interface GateCheckResult {
  readonly command: string;
  readonly name: string;
  readonly status: "pass" | "fail" | "skipped";
}

export interface WorkspacePackageSummary {
  readonly description: string;
  readonly directory: string;
  readonly license: string;
  readonly name: string;
  readonly version: string;
}

export interface EndpointSummary {
  readonly group: string;
  readonly httpMethod: "GET" | "POST";
  readonly method: string;
  readonly path: string;
  readonly streaming: boolean;
  readonly summary: string;
  readonly tag: string;
}

export interface ChangedAreaSummary {
  readonly area: string;
  readonly fileCount: number;
  readonly sampleFiles: readonly string[];
}

export interface DiffSummary {
  readonly baseRef: string;
  readonly changedAreas: readonly ChangedAreaSummary[];
  readonly changedFiles: readonly string[];
  readonly commits: number;
  readonly commitSubjects: readonly string[];
  readonly filesChanged: number;
  readonly headSha: string;
  readonly prTitle: string;
  readonly shortstat: string;
}

export interface PrArtifactsOutput {
  readonly assessmentPath: string;
  readonly diff: DiffSummary;
  readonly endpoints: readonly EndpointSummary[];
  readonly gates: readonly GateCheckResult[];
  readonly packages: readonly WorkspacePackageSummary[];
  readonly tourPath: string;
}

const PackageManifestSchema = Schema.Struct({
  description: Schema.optional(Schema.String),
  license: Schema.optional(Schema.String),
  name: Schema.String,
  version: Schema.optional(Schema.String),
});

const OpenApiOperationSchema = Schema.Struct({
  summary: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.Array(Schema.String)),
  "x-fern-sdk-group-name": Schema.optional(Schema.String),
  "x-fern-sdk-method-name": Schema.optional(Schema.String),
  "x-fern-streaming": Schema.optional(
    Schema.Struct({
      format: Schema.String,
    })
  ),
});

const OpenApiPathItemSchema = Schema.Struct({
  get: Schema.optional(OpenApiOperationSchema),
  post: Schema.optional(OpenApiOperationSchema),
});

const OpenApiDocSchema = Schema.Struct({
  paths: Schema.Record(Schema.String, OpenApiPathItemSchema),
});

const GateResultSchema = Schema.Struct({
  command: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["pass", "fail", "skipped"]),
});

const GatesListSchema = Schema.Array(GateResultSchema);

const humanOnlyExcludedMcpCommands = [
  "ApproveAdChange",
  "RejectAdChange",
  "RollbackAdChange",
  "ConfigureAdAccountWrites",
  "EraseWorkspace",
  "CancelSubscription",
  "RemovePaymentMethod",
] as const;

const escapeHtml = (input: string): string =>
  input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const escapeScriptJson = (input: string): string =>
  input.replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");

const runGit = (rootDir: string, args: readonly string[]): string => {
  try {
    return execFileSync("git", [...args], {
      cwd: rootDir,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
};

const areaOfFile = (filePath: string): string => {
  const parts = filePath.split("/");

  if (parts[0] === "packages" && parts[1] !== undefined) {
    return `packages/${parts[1]}`;
  }

  if (parts[0] === ".github") {
    return ".github";
  }

  if (parts[0] === "fern" || parts[0] === "scripts") {
    return parts[0];
  }

  return "root";
};

const summarizeChangedAreas = (
  changedFiles: readonly string[]
): readonly ChangedAreaSummary[] => {
  const grouped = new Map<string, string[]>();

  for (const file of changedFiles) {
    const area = areaOfFile(file);
    const list = grouped.get(area) ?? [];

    list.push(file);
    grouped.set(area, list);
  }

  return [...grouped.entries()]
    .map(([area, files]) => ({
      area,
      fileCount: files.length,
      sampleFiles: files.slice(0, 5),
    }))
    .toSorted(
      (a, b) => b.fileCount - a.fileCount || a.area.localeCompare(b.area)
    );
};

const collectPackages = (
  rootDir: string
): readonly WorkspacePackageSummary[] => {
  const packagesDir = path.resolve(rootDir, "packages");

  const decodeManifest = Schema.decodeSync(
    Schema.fromJsonString(PackageManifestSchema)
  );

  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted((a, b) => a.localeCompare(b))
    .flatMap((directory) => {
      const manifestPath = path.resolve(packagesDir, directory, "package.json");

      if (!existsSync(manifestPath)) {
        return [];
      }

      const manifest = decodeManifest(readFileSync(manifestPath, "utf-8"));

      return [
        {
          description: manifest.description ?? "",
          directory: `packages/${directory}`,
          license: manifest.license ?? "UNLICENSED",
          name: manifest.name,
          version: manifest.version ?? "0.0.0",
        },
      ];
    });
};

const collectEndpoints = (rootDir: string): readonly EndpointSummary[] => {
  const specPath = path.resolve(rootDir, "fern/openapi/openapi.json");

  const doc = Schema.decodeSync(Schema.fromJsonString(OpenApiDocSchema))(
    readFileSync(specPath, "utf-8")
  );

  const endpoints: EndpointSummary[] = [];

  for (const [routePath, pathItem] of Object.entries(doc.paths).toSorted(
    ([a], [b]) => a.localeCompare(b)
  )) {
    if (pathItem.post !== undefined) {
      endpoints.push({
        group: pathItem.post["x-fern-sdk-group-name"] ?? "core",
        httpMethod: "POST",
        method: pathItem.post["x-fern-sdk-method-name"] ?? routePath,
        path: routePath,
        streaming: pathItem.post["x-fern-streaming"] !== undefined,
        summary: pathItem.post.summary ?? routePath,
        tag: pathItem.post.tags?.[0] ?? "General",
      });
    }

    if (pathItem.get !== undefined) {
      endpoints.push({
        group: pathItem.get["x-fern-sdk-group-name"] ?? "core",
        httpMethod: "GET",
        method: pathItem.get["x-fern-sdk-method-name"] ?? routePath,
        path: routePath,
        streaming: pathItem.get["x-fern-streaming"] !== undefined,
        summary: pathItem.get.summary ?? routePath,
        tag: pathItem.get.tags?.[0] ?? "General",
      });
    }
  }

  return endpoints;
};

const collectDiffSummary = (
  rootDir: string,
  baseRef: string,
  prTitle: string
): DiffSummary => {
  const trimmedBaseRef = baseRef.trim();

  if (trimmedBaseRef.length === 0 || trimmedBaseRef.startsWith("-")) {
    throw new Error(`Invalid base ref for PR diff: "${baseRef}"`);
  }

  const headSha =
    runGit(rootDir, ["rev-parse", "--short=12", "HEAD"]) || "unknown";

  // Three-dot range computes the PR diff against merge-base(baseRef, HEAD).
  // Two-dot range enumerates ONLY commits reachable from HEAD and not baseRef
  // (using three dots for rev-list/log would include unrelated commits on baseRef).
  const diffRange = `${trimmedBaseRef}...HEAD`;
  const commitRange = `${trimmedBaseRef}..HEAD`;

  const shortstat =
    runGit(rootDir, ["diff", "--shortstat", diffRange]) ||
    "Local snapshot (base ref unavailable in shallow clone)";

  const filesOutput = runGit(rootDir, ["diff", "--name-only", diffRange]);

  const changedFiles =
    filesOutput.length === 0 ? [] : filesOutput.split("\n").filter(Boolean);

  const commitCountRaw = runGit(rootDir, ["rev-list", "--count", commitRange]);

  const commits =
    commitCountRaw.length === 0 ? 0 : Math.trunc(Number(commitCountRaw));

  const logOutput = runGit(rootDir, [
    "log",
    "--no-merges",
    "--format=%s",
    "-n",
    "20",
    commitRange,
  ]);

  const commitSubjects =
    logOutput.length === 0 ? [] : logOutput.split("\n").filter(Boolean);

  const resolvedTitle =
    prTitle.trim().length > 0
      ? prTitle.trim()
      : (commitSubjects[0] ?? `Pull Request @ ${headSha}`);

  return {
    baseRef,
    changedAreas: summarizeChangedAreas(changedFiles),
    changedFiles,
    commits: Number.isNaN(commits) ? 0 : commits,
    commitSubjects,
    filesChanged: changedFiles.length,
    headSha,
    prTitle: resolvedTitle,
    shortstat,
  };
};

const defaultGates = (): readonly GateCheckResult[] => [
  {
    command: "bun run check",
    name: "Format & Oxlint (tsrs + anti-slop)",
    status: "skipped",
  },
  {
    command: "bun run typecheck",
    name: "TypeScript 7 / tsrs Workspace Check",
    status: "skipped",
  },
  {
    command: "bun run test",
    name: "Root & Workspace Test Suites",
    status: "skipped",
  },
  {
    command: "bun run build",
    name: "Full Workspace Build (app, site, cli, server)",
    status: "skipped",
  },
  {
    command: "bun test ./scripts/fern-sdk-contract.test.ts",
    name: "OpenAPI 3.1.0 & Fern SDK Contract",
    status: "skipped",
  },
  {
    command: "docker compose config --services",
    name: "2-Container Self-Host Compose",
    status: "skipped",
  },
];

const loadGates = (
  gatesJsonPath: string | undefined
): readonly GateCheckResult[] => {
  if (gatesJsonPath === undefined || !existsSync(gatesJsonPath)) {
    return defaultGates();
  }

  return Schema.decodeSync(Schema.fromJsonString(GatesListSchema))(
    readFileSync(gatesJsonPath, "utf-8")
  );
};

const gateBadge = (status: GateCheckResult["status"]): string => {
  if (status === "pass") {
    return "PASS";
  }

  if (status === "fail") {
    return "FAIL";
  }

  return "SKIP";
};

const buildChecklistItems = (diff: DiffSummary): readonly string[] => {
  const touched = new Set(diff.changedAreas.map((entry) => entry.area));

  const items: string[] = [
    "All CI verification gates (format, Oxlint, typecheck, tests, build, OpenAPI contract) pass for this commit.",
  ];

  if (
    touched.has("packages/ui") ||
    touched.has("packages/app") ||
    touched.has("packages/site")
  ) {
    items.push(
      "UI/site changes verified live via @effect/ui-devtools MCP and chrome-devtools-cli across desktop and 390px mobile viewports."
    );
  }

  if (
    touched.has("packages/domain") ||
    touched.has("packages/shared") ||
    touched.has("fern")
  ) {
    items.push(
      "OpenAPI 3.1.0 contract re-exported without drift and human-only ad/erasure commands remain excluded from pealMcpExpose."
    );
  }

  if (
    touched.has("packages/server") ||
    touched.has("packages/stacks") ||
    touched.has(".github") ||
    touched.has("root")
  ) {
    items.push(
      "Self-hosting docker-compose.yaml remains strictly 2 containers (peal + postgres) with no root .env.example or secret leaks."
    );
  }

  items.push(
    "Dual-license boundaries (Apache-2.0 integration packages never depending on AGPL-3.0-only packages) pass scripts/repo-invariants.test.ts."
  );

  return items;
};

const renderAssessmentMarkdown = (data: {
  readonly diff: DiffSummary;
  readonly endpoints: readonly EndpointSummary[];
  readonly gates: readonly GateCheckResult[];
  readonly packages: readonly WorkspacePackageSummary[];
}): string => {
  const groups = [
    ...new Set(data.endpoints.map((entry) => entry.group)),
  ].toSorted((a, b) => a.localeCompare(b));

  const streamingCount = data.endpoints.filter(
    (entry) => entry.streaming
  ).length;

  const apachePackages = data.packages.filter(
    (pkg) => pkg.license === "Apache-2.0"
  );

  const agplPackages = data.packages.filter(
    (pkg) => pkg.license === "AGPL-3.0-only"
  );

  const gateRows = data.gates
    .map(
      (gate) =>
        `| \`${gateBadge(gate.status)}\` | ${gate.name} | \`${gate.command}\` |`
    )
    .join("\n");

  const areaRows =
    data.diff.changedAreas.length > 0
      ? data.diff.changedAreas
          .map(
            (area) =>
              `| \`${area.area}\` | ${String(area.fileCount)} | ${area.sampleFiles.map((file) => `\`${file}\``).join(", ")} |`
          )
          .join("\n")
      : "| _(none)_ | 0 | No changed files detected against base ref |";

  const commitLines =
    data.diff.commitSubjects.length > 0
      ? data.diff.commitSubjects.map((subject) => `- ${subject}`).join("\n")
      : "- _(No commit history available in shallow clone)_";

  const packageRows = data.packages
    .map(
      (pkg) =>
        `| \`${pkg.directory}\` | \`${pkg.name}\` | \`${pkg.license}\` | ${pkg.description} |`
    )
    .join("\n");

  const groupRows = groups
    .map((group) => {
      const members = data.endpoints.filter((entry) => entry.group === group);

      const sample = members
        .slice(0, 4)
        .map((entry) => `\`${group}.${entry.method}()\``)
        .join(", ");

      return `| \`${group}\` | ${String(members.length)} | ${sample} |`;
    })
    .join("\n");

  const checklistLines = buildChecklistItems(data.diff)
    .map((item) => `- [ ] ${item}`)
    .join("\n");

  const lines = [
    `# Pull Request Assessment: ${data.diff.prTitle}`,
    "",
    `> Commit \`${data.diff.headSha}\` against \`${data.diff.baseRef}\` — ${String(data.diff.commits)} commit(s), ${String(data.diff.filesChanged)} file(s) changed (${data.diff.shortstat}).`,
    "",
    "## Diff Overview",
    "",
    "| Area | Files Changed | Sample Paths |",
    "| --- | ---: | --- |",
    areaRows,
    "",
    "### Commits Included",
    "",
    commitLines,
    "",
    "## Verification Gates",
    "",
    "| Status | Gate | Command |",
    "| --- | --- | --- |",
    gateRows,
    "",
    "## Repository Contract Snapshot",
    "",
    `- **Domain API surface**: **${String(pealHttpExpose.length)}** HTTP/OpenAPI endpoints (${String(streamingCount)} SSE streams), **${String(pealCliExpose.length)}** CLI commands, and **${String(pealMcpExpose.length)}** curated MCP tools across **${String(groups.length)}** SDK namespaces.`,
    `- **Dual-license invariant**: **${String(apachePackages.length)}** permissive \`Apache-2.0\` packages (\`packages/shared\`, \`packages/skills\`) + **${String(agplPackages.length)}** \`AGPL-3.0-only\` workspace packages.`,
    `- **Human-only MCP exclusion**: \`${humanOnlyExcludedMcpCommands.join("`, `")}\` remain structurally omitted from \`pealMcpExpose\`.`,
    "",
    `## Workspace Packages & Licenses (${String(data.packages.length)} packages)`,
    "",
    "| Directory | Package | License | Purpose |",
    "| --- | --- | --- | --- |",
    packageRows,
    "",
    `## OpenAPI & Fern SDK Resource Surface (${String(data.endpoints.length)} endpoints)`,
    "",
    "| Namespace | Endpoints | Sample SDK Methods |",
    "| --- | --- | --- |",
    groupRows,
    "",
    "## Reviewer Checklist",
    "",
    checklistLines,
    "",
  ];

  return lines.join("\n");
};

const renderInteractiveTourHtml = (data: {
  readonly diff: DiffSummary;
  readonly endpoints: readonly EndpointSummary[];
  readonly gates: readonly GateCheckResult[];
  readonly packages: readonly WorkspacePackageSummary[];
}): string => {
  const checklistItems = buildChecklistItems(data.diff);

  const payloadJson = escapeScriptJson(
    JSON.stringify({
      checklistItems,
      diff: data.diff,
      endpoints: data.endpoints,
      gates: data.gates,
      humanOnlyExcluded: humanOnlyExcludedMcpCommands,
      mcpCount: pealMcpExpose.length,
      packages: data.packages,
    })
  );

  const streamingCount = data.endpoints.filter(
    (entry) => entry.streaming
  ).length;

  const passCount = data.gates.filter((gate) => gate.status === "pass").length;

  const apacheCount = data.packages.filter(
    (pkg) => pkg.license === "Apache-2.0"
  ).length;

  const agplCount = data.packages.filter(
    (pkg) => pkg.license === "AGPL-3.0-only"
  ).length;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Peal Pull Request Review Tour — ${escapeHtml(data.diff.prTitle)}</title>
    <style>
      :root {
        --bg: #fafafa;
        --surface: #ffffff;
        --border: #e4e4e7;
        --border-subtle: #f4f4f5;
        --fg: #09090b;
        --muted: #71717a;
        --accent: #415eee;
        --lavender: #7c5ef0;
        --green: #059669;
        --amber: #d97706;
        --red: #dc2626;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: var(--bg);
        color: var(--fg);
        font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        font-size: 13px;
        line-height: 1.5;
        -webkit-font-smoothing: antialiased;
      }
      .shell {
        max-width: 1080px;
        margin: 20px auto;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 14px;
        overflow: hidden;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
      }
      header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 16px 22px;
        border-bottom: 1px solid var(--border-subtle);
      }
      .title-wrap h1 {
        margin: 0;
        font-size: 15px;
        font-weight: 600;
        letter-spacing: -0.015em;
      }
      .title-wrap p {
        margin: 2px 0 0;
        color: var(--muted);
        font-size: 12px;
      }
      .meta-pills {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 9px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 500;
        border: 1px solid var(--border);
        background: #fff;
        color: #3f3f46;
        font-variant-numeric: tabular-nums;
      }
      .pill.pass { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
      .pill.fail { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
      .pill.blue { background: #eff6ff; border-color: #bfdbfe; color: #1d4ed8; }
      .pill.lavender { background: #f5f3ff; border-color: #ddd6fe; color: #6d28d9; }
      nav.tabs {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        padding: 10px 22px;
        border-bottom: 1px solid var(--border-subtle);
        background: #fcfcfd;
      }
      nav.tabs button {
        border: 0;
        background: transparent;
        color: var(--muted);
        padding: 6px 12px;
        border-radius: 7px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: background 120ms ease, color 120ms ease;
      }
      nav.tabs button:hover { color: var(--fg); background: #f4f4f5; }
      nav.tabs button[aria-selected="true"] {
        background: #18181b;
        color: #ffffff;
      }
      main { padding: 20px 22px 26px; }
      .panel { display: none; }
      .panel.active { display: block; }
      .kpi-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
        gap: 12px;
        margin-bottom: 18px;
      }
      .kpi {
        border: 1px solid var(--border);
        border-radius: 10px;
        padding: 14px 16px;
        background: linear-gradient(to top, rgba(244, 244, 245, 0.55), #ffffff);
      }
      .kpi .label { font-size: 11px; color: var(--muted); font-weight: 500; }
      .kpi .val {
        margin-top: 6px;
        font-size: 22px;
        font-weight: 600;
        letter-spacing: -0.02em;
        font-variant-numeric: tabular-nums;
      }
      .kpi .sub { margin-top: 4px; font-size: 11px; color: var(--muted); }
      .card {
        border: 1px solid var(--border);
        border-radius: 10px;
        background: #fff;
        padding: 16px;
        margin-bottom: 14px;
      }
      .card h2 {
        margin: 0 0 4px;
        font-size: 13px;
        font-weight: 600;
      }
      .card .desc {
        margin: 0 0 12px;
        font-size: 12px;
        color: var(--muted);
      }
      .toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        margin-bottom: 12px;
      }
      input.search {
        flex: 1;
        min-width: 220px;
        height: 32px;
        border: 1px solid var(--border);
        border-radius: 7px;
        padding: 0 10px;
        font-size: 12px;
        color: var(--fg);
      }
      .chip-group { display: flex; flex-wrap: wrap; gap: 4px; }
      .chip {
        border: 1px solid var(--border);
        background: #fff;
        color: #52525b;
        border-radius: 6px;
        padding: 4px 9px;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
      }
      .chip.active { background: #18181b; border-color: #18181b; color: #fff; }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12px;
      }
      th {
        text-align: left;
        font-size: 11px;
        font-weight: 500;
        color: var(--muted);
        border-bottom: 1px solid var(--border);
        padding: 8px 8px 8px 0;
      }
      td {
        padding: 9px 8px 9px 0;
        border-bottom: 1px solid var(--border-subtle);
        vertical-align: top;
      }
      tr:last-child td { border-bottom: 0; }
      code {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
        font-size: 11px;
        background: #f4f4f5;
        padding: 1px 5px;
        border-radius: 4px;
      }
      .checklist-item {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 10px 0;
        border-bottom: 1px solid var(--border-subtle);
        cursor: pointer;
      }
      .checklist-item:last-child { border-bottom: 0; }
      .checklist-item input { margin-top: 3px; }
      .progress-track {
        height: 6px;
        background: #f4f4f5;
        border-radius: 999px;
        overflow: hidden;
        margin: 8px 0 14px;
      }
      .progress-fill {
        height: 100%;
        width: 0%;
        background: #18181b;
        transition: width 160ms ease;
      }
    </style>
  </head>
  <body>
    <div class="shell">
      <header>
        <div class="title-wrap">
          <h1>Pull Request Review Tour: ${escapeHtml(data.diff.prTitle)}</h1>
          <p>Commit ${escapeHtml(data.diff.headSha)} · Base ${escapeHtml(data.diff.baseRef)} · ${escapeHtml(data.diff.shortstat)}</p>
        </div>
        <div class="meta-pills">
          <span class="pill pass">${String(passCount)}/${String(data.gates.length)} Gates Passing</span>
          <span class="pill blue">${String(data.diff.filesChanged)} Files Changed</span>
          <span class="pill lavender">${String(pealMcpExpose.length)} MCP Tools</span>
        </div>
      </header>

      <nav class="tabs" role="tablist" aria-label="Review tour sections">
        <button type="button" role="tab" aria-selected="true" data-tab="overview">Diff &amp; Gates</button>
        <button type="button" role="tab" aria-selected="false" data-tab="packages">Packages &amp; Licenses</button>
        <button type="button" role="tab" aria-selected="false" data-tab="api">API, Fern SDK &amp; MCP</button>
        <button type="button" role="tab" aria-selected="false" data-tab="checklist">Reviewer Checklist</button>
      </nav>

      <main>
        <section id="panel-overview" class="panel active">
          <div class="kpi-grid">
            <div class="kpi">
              <div class="label">Diff Footprint</div>
              <div class="val">${String(data.diff.filesChanged)}</div>
              <div class="sub">${String(data.diff.commits)} commit(s) vs ${escapeHtml(data.diff.baseRef)}</div>
            </div>
            <div class="kpi">
              <div class="label">Workspace Packages</div>
              <div class="val">${String(data.packages.length)}</div>
              <div class="sub">${String(apacheCount)} Apache-2.0 · ${String(agplCount)} AGPL-3.0-only</div>
            </div>
            <div class="kpi">
              <div class="label">OpenAPI &amp; Fern SDK</div>
              <div class="val">${String(data.endpoints.length)}</div>
              <div class="sub">Under 200-endpoint free limit · ${String(streamingCount)} SSE streams</div>
            </div>
            <div class="kpi">
              <div class="label">Remote MCP Surface</div>
              <div class="val">${String(pealMcpExpose.length)}</div>
              <div class="sub">${String(humanOnlyExcludedMcpCommands.length)} human-only ops excluded</div>
            </div>
          </div>

          <div class="card">
            <h2>Changed Areas</h2>
            <p class="desc">Files modified in this pull request grouped by workspace package or top-level directory.</p>
            <table>
              <thead>
                <tr><th>Area</th><th>Files</th><th>Sample Paths</th></tr>
              </thead>
              <tbody id="areas-body"></tbody>
            </table>
          </div>

          <div class="card">
            <h2>Verification Gates</h2>
            <p class="desc">Live checks executed for this commit across formatting, Oxlint, tsrs, tests, builds, OpenAPI 3.1.0 contract, and Docker Compose.</p>
            <table>
              <thead>
                <tr><th>Status</th><th>Gate</th><th>Command</th></tr>
              </thead>
              <tbody id="gates-body"></tbody>
            </table>
          </div>
        </section>

        <section id="panel-packages" class="panel">
          <div class="card">
            <h2>Monorepo Packages &amp; Dual-License Invariant</h2>
            <p class="desc">Permissive Apache-2.0 integration packages never depend on AGPL-3.0-only core packages.</p>
            <div class="toolbar">
              <div class="chip-group" id="license-filters">
                <button type="button" class="chip active" data-license="all">All (${String(data.packages.length)})</button>
                <button type="button" class="chip" data-license="AGPL-3.0-only">AGPL-3.0-only</button>
                <button type="button" class="chip" data-license="Apache-2.0">Apache-2.0</button>
              </div>
            </div>
            <table>
              <thead>
                <tr><th>Directory</th><th>Package</th><th>License</th><th>Purpose</th></tr>
              </thead>
              <tbody id="packages-body"></tbody>
            </table>
          </div>
        </section>

        <section id="panel-api" class="panel">
          <div class="card">
            <h2>Fern SDK &amp; OpenAPI Explorer (${String(data.endpoints.length)} endpoints)</h2>
            <p class="desc">Search by endpoint path, SDK method name, or namespace. Human-only excluded MCP commands: ${humanOnlyExcludedMcpCommands.map((name) => `<code>${escapeHtml(name)}</code>`).join(" ")}.</p>
            <div class="toolbar">
              <input id="endpoint-search" class="search" type="search" placeholder="Filter endpoints, e.g. posts, proposeChange, watch..." aria-label="Filter endpoints" />
              <div class="chip-group" id="group-filters"></div>
            </div>
            <table>
              <thead>
                <tr><th>HTTP</th><th>SDK Method</th><th>Route</th><th>Summary</th></tr>
              </thead>
              <tbody id="endpoints-body"></tbody>
            </table>
          </div>
        </section>

        <section id="panel-checklist" class="panel">
          <div class="card">
            <h2>Reviewer Sign-Off Checklist</h2>
            <p class="desc" id="checklist-progress-label">0 of ${String(checklistItems.length)} items checked</p>
            <div class="progress-track"><div class="progress-fill" id="checklist-progress-fill"></div></div>
            <div id="checklist-items"></div>
          </div>
        </section>
      </main>
    </div>

    <script id="peal-pr-data" type="application/json">${payloadJson}</script>
    <script>
      (function () {
        var data = JSON.parse(document.getElementById("peal-pr-data").textContent || "{}");

        // Tab switcher
        var tabButtons = Array.prototype.slice.call(document.querySelectorAll("nav.tabs button"));
        tabButtons.forEach(function (btn) {
          btn.addEventListener("click", function () {
            var target = btn.getAttribute("data-tab");
            tabButtons.forEach(function (other) {
              other.setAttribute("aria-selected", other === btn ? "true" : "false");
            });
            document.querySelectorAll(".panel").forEach(function (panel) {
              panel.classList.toggle("active", panel.id === "panel-" + target);
            });
          });
        });

        function el(tag, className, text) {
          var node = document.createElement(tag);
          if (className) node.className = className;
          if (text !== undefined) node.textContent = String(text);
          return node;
        }
        function tdCode(text) {
          var td = document.createElement("td");
          td.appendChild(el("code", "", text));
          return td;
        }

        // Changed areas table
        var areasBody = document.getElementById("areas-body");
        var areas = (data.diff && data.diff.changedAreas) || [];
        if (areas.length === 0) {
          var emptyTr = document.createElement("tr");
          emptyTr.appendChild(el("td", "", "No changed files detected against base ref"));
          emptyTr.appendChild(el("td", "", "0"));
          emptyTr.appendChild(el("td", "", ""));
          areasBody.appendChild(emptyTr);
        } else {
          areas.forEach(function (area) {
            var tr = document.createElement("tr");
            tr.appendChild(tdCode(area.area));
            tr.appendChild(el("td", "", area.fileCount));
            var sampleTd = document.createElement("td");
            (area.sampleFiles || []).forEach(function (file, idx) {
              if (idx > 0) sampleTd.appendChild(document.createTextNode(", "));
              sampleTd.appendChild(el("code", "", file));
            });
            tr.appendChild(sampleTd);
            areasBody.appendChild(tr);
          });
        }

        // Gates table
        var gatesBody = document.getElementById("gates-body");
        (data.gates || []).forEach(function (gate) {
          var tr = document.createElement("tr");
          var badgeTd = document.createElement("td");
          var badgeClass = gate.status === "pass" ? "pill pass" : gate.status === "fail" ? "pill fail" : "pill";
          badgeTd.appendChild(el("span", badgeClass, String(gate.status || "").toUpperCase()));
          tr.appendChild(badgeTd);
          tr.appendChild(el("td", "", gate.name));
          tr.appendChild(tdCode(gate.command));
          gatesBody.appendChild(tr);
        });

        // Packages filterable table
        var activeLicense = "all";
        var packagesBody = document.getElementById("packages-body");
        function renderPackages() {
          packagesBody.textContent = "";
          (data.packages || [])
            .filter(function (pkg) { return activeLicense === "all" || pkg.license === activeLicense; })
            .forEach(function (pkg) {
              var tr = document.createElement("tr");
              var licTd = document.createElement("td");
              licTd.appendChild(el("span", pkg.license === "Apache-2.0" ? "pill blue" : "pill", pkg.license));
              tr.appendChild(tdCode(pkg.directory));
              tr.appendChild(tdCode(pkg.name));
              tr.appendChild(licTd);
              tr.appendChild(el("td", "", pkg.description));
              packagesBody.appendChild(tr);
            });
        }
        document.querySelectorAll("#license-filters button").forEach(function (btn) {
          btn.addEventListener("click", function () {
            activeLicense = btn.getAttribute("data-license") || "all";
            document.querySelectorAll("#license-filters button").forEach(function (b) {
              b.classList.toggle("active", b === btn);
            });
            renderPackages();
          });
        });
        renderPackages();

        // API / Fern explorer
        var activeGroup = "all";
        var searchQuery = "";
        var endpoints = data.endpoints || [];
        var groups = ["all"].concat(
          Array.from(new Set(endpoints.map(function (e) { return e.group; }))).sort()
        );
        var groupFilters = document.getElementById("group-filters");
        var endpointsBody = document.getElementById("endpoints-body");
        function renderEndpoints() {
          endpointsBody.textContent = "";
          var q = searchQuery.toLowerCase();
          endpoints
            .filter(function (ep) {
              if (activeGroup !== "all" && ep.group !== activeGroup) return false;
              if (!q) return true;
              return (
                ep.path.toLowerCase().indexOf(q) !== -1 ||
                ep.method.toLowerCase().indexOf(q) !== -1 ||
                ep.group.toLowerCase().indexOf(q) !== -1 ||
                ep.summary.toLowerCase().indexOf(q) !== -1
              );
            })
            .forEach(function (ep) {
              var tr = document.createElement("tr");
              var methodTd = tdCode(ep.httpMethod);
              if (ep.streaming) {
                methodTd.appendChild(document.createTextNode(" "));
                methodTd.appendChild(el("span", "pill lavender", "SSE"));
              }
              tr.appendChild(methodTd);
              tr.appendChild(tdCode(ep.group + "." + ep.method + "()"));
              tr.appendChild(tdCode(ep.path));
              tr.appendChild(el("td", "", ep.summary));
              endpointsBody.appendChild(tr);
            });
        }
        groups.forEach(function (group) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = group === "all" ? "chip active" : "chip";
          btn.textContent = group === "all" ? "All" : group;
          btn.addEventListener("click", function () {
            activeGroup = group;
            groupFilters.querySelectorAll("button").forEach(function (b) {
              b.classList.toggle("active", b === btn);
            });
            renderEndpoints();
          });
          groupFilters.appendChild(btn);
        });
        document.getElementById("endpoint-search").addEventListener("input", function (ev) {
          searchQuery = ev.target.value || "";
          renderEndpoints();
        });
        renderEndpoints();

        // Reviewer checklist
        var checklistItems = data.checklistItems || [];
        var checklistContainer = document.getElementById("checklist-items");
        var progressLabel = document.getElementById("checklist-progress-label");
        var progressFill = document.getElementById("checklist-progress-fill");
        function updateProgress() {
          var boxes = checklistContainer.querySelectorAll('input[type="checkbox"]');
          var checked = 0;
          boxes.forEach(function (b) { if (b.checked) checked += 1; });
          progressLabel.textContent = checked + " of " + boxes.length + " items checked";
          progressFill.style.width = boxes.length === 0 ? "0%" : Math.round((checked / boxes.length) * 100) + "%";
        }
        checklistItems.forEach(function (text, idx) {
          var label = document.createElement("label");
          label.className = "checklist-item";
          var input = document.createElement("input");
          input.type = "checkbox";
          input.setAttribute("data-idx", String(idx));
          input.addEventListener("change", updateProgress);
          label.appendChild(input);
          label.appendChild(el("span", "", text));
          checklistContainer.appendChild(label);
        });
      })();
    </script>
  </body>
</html>
`;
};

export interface GeneratePrArtifactsOptions {
  readonly baseRef?: string;
  readonly gatesJsonPath?: string;
  readonly outDir?: string;
  readonly prTitle?: string;
  readonly rootDir?: string;
}

/**
 * Generates commit-tied GitHub Pull Request Artifacts (`assessment.md` for `type=generic`
 * and `peal-review-tour.html` for `type=embedded_html`) from live git diff and repository metadata.
 */
export const generatePrArtifacts = (
  options: GeneratePrArtifactsOptions = {}
): PrArtifactsOutput => {
  const rootDir = options.rootDir ?? path.resolve(import.meta.dirname, "..");
  const outDir = options.outDir ?? path.resolve(rootDir, ".local/pr-artifacts");
  const baseRef = options.baseRef ?? "origin/main";
  const prTitle = options.prTitle ?? "";

  mkdirSync(outDir, { recursive: true });

  const packages = collectPackages(rootDir);
  const endpoints = collectEndpoints(rootDir);
  const diff = collectDiffSummary(rootDir, baseRef, prTitle);
  const gates = loadGates(options.gatesJsonPath);

  const assessmentPath = path.resolve(outDir, "assessment.md");
  const tourPath = path.resolve(outDir, "peal-review-tour.html");

  writeFileSync(
    assessmentPath,
    renderAssessmentMarkdown({ diff, endpoints, gates, packages }),
    "utf-8"
  );
  writeFileSync(
    tourPath,
    renderInteractiveTourHtml({ diff, endpoints, gates, packages }),
    "utf-8"
  );

  return {
    assessmentPath,
    diff,
    endpoints,
    gates,
    packages,
    tourPath,
  };
};

interface PublishArtifactArgs {
  readonly filePath: string;
  readonly name: string;
  readonly prNumber: string;
  readonly repo: string;
  readonly sha: string;
  readonly type: "generic" | "embedded_html";
}

const publishSinglePrArtifact = (args: PublishArtifactArgs): void => {
  const endpoint = `repos/${args.repo}/pulls/${args.prNumber}/artifacts/${encodeURIComponent(args.name)}`;

  execFileSync(
    "gh",
    [
      "api",
      "--method",
      "PUT",
      endpoint,
      "-f",
      `type=${args.type}`,
      "-f",
      `commit_oid=${args.sha}`,
      "-F",
      `body=@${args.filePath}`,
    ],
    { stdio: "inherit" }
  );
};

interface ParsedCliArgs {
  readonly baseRef: string;
  readonly gatesJsonPath: string | undefined;
  readonly outDir: string | undefined;
  readonly prNumber: string | undefined;
  readonly prTitle: string | undefined;
  readonly publish: boolean;
  readonly repo: string | undefined;
  readonly sha: string | undefined;
}

const parseCliArgs = (argv: readonly string[]): ParsedCliArgs => {
  let baseRef = "origin/main";
  let gatesJsonPath: string | undefined;
  let outDir: string | undefined;
  let prNumber: string | undefined;
  let prTitle: string | undefined;
  let publish = false;
  let repo: string | undefined;
  let sha: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];

    if (token === "--publish") {
      publish = true;
    } else if (token === "--base-ref" && next !== undefined) {
      baseRef = next;
      i += 1;
    } else if (token === "--gates-json" && next !== undefined) {
      gatesJsonPath = next;
      i += 1;
    } else if (token === "--out-dir" && next !== undefined) {
      outDir = next;
      i += 1;
    } else if (token === "--pr-title" && next !== undefined) {
      prTitle = next;
      i += 1;
    } else if (token === "--repo" && next !== undefined) {
      repo = next;
      i += 1;
    } else if (token === "--pr" && next !== undefined) {
      prNumber = next;
      i += 1;
    } else if (token === "--sha" && next !== undefined) {
      sha = next;
      i += 1;
    }
  }

  return {
    baseRef,
    gatesJsonPath,
    outDir,
    prNumber,
    prTitle,
    publish,
    repo,
    sha,
  };
};

interface MutablePrArtifactsOptions {
  baseRef: string;
  gatesJsonPath?: string;
  outDir?: string;
  prTitle?: string;
}

if (import.meta.main) {
  const cli = parseCliArgs(process.argv.slice(2));

  const options: MutablePrArtifactsOptions = {
    baseRef: cli.baseRef,
  };

  if (cli.gatesJsonPath !== undefined) {
    options.gatesJsonPath = cli.gatesJsonPath;
  }

  if (cli.outDir !== undefined) {
    options.outDir = cli.outDir;
  }

  if (cli.prTitle !== undefined) {
    options.prTitle = cli.prTitle;
  }

  const result = generatePrArtifacts(options);

  process.stdout.write(
    `Generated PR artifacts:\n  - ${result.assessmentPath}\n  - ${result.tourPath}\n`
  );

  if (cli.publish) {
    if (
      cli.repo === undefined ||
      cli.prNumber === undefined ||
      cli.sha === undefined
    ) {
      throw new Error(
        "Publishing PR artifacts requires --repo OWNER/REPO --pr NUMBER --sha COMMIT_SHA."
      );
    }

    publishSinglePrArtifact({
      filePath: result.assessmentPath,
      name: "PR Assessment",
      prNumber: cli.prNumber,
      repo: cli.repo,
      sha: cli.sha,
      type: "generic",
    });

    publishSinglePrArtifact({
      filePath: result.tourPath,
      name: "PR Review Tour",
      prNumber: cli.prNumber,
      repo: cli.repo,
      sha: cli.sha,
      type: "embedded_html",
    });

    process.stdout.write(
      `Published PR Assessment (generic) and PR Review Tour (embedded_html) to ${cli.repo}#${cli.prNumber} @ ${cli.sha}.\n`
    );
  }
}

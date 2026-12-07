// Core diagram types and product/publishing architecture variants shared by
// `<Diagram>` and the agent-facing Markdown serializer.

export type DiagramVariant =
  | "partner-multitenant"
  | "platform-architecture"
  | "post-lifecycle"
  | "webhook-flow";

export type DiagramTone =
  | "brand"
  | "danger"
  | "neutral"
  | "success"
  | "warning";

export interface DiagramNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly sublabel?: readonly string[];
  readonly eyebrow?: string;
  readonly tone: DiagramTone;
}

export interface DiagramEdge {
  readonly d: string;
  readonly label?: string;
  readonly labelX?: number;
  readonly labelY?: number;
  readonly dashed?: boolean;
  readonly tone?: DiagramTone;
}

export interface DiagramGroup {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly label: string;
}

export interface DiagramDefinition {
  readonly variant: DiagramVariant;
  readonly defaultTitle: string;
  readonly defaultCaption: string;
  readonly viewBox: string;
  readonly groups: readonly DiagramGroup[];
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly DiagramEdge[];
  readonly mermaidFallback: string;
}

export const platformArchitectureDiagram: DiagramDefinition = {
  defaultCaption:
    "PealCreative and PealAPI share one Effect-powered domain core, Postgres ledger, S3 media store, and 15 platform connectors.",
  defaultTitle: "Peal platform architecture",
  edges: [
    { d: "M 202 100 H 271" },
    { d: "M 202 164 H 271" },
    { d: "M 458 131 H 495" },
    { d: "M 682 100 H 733" },
    { d: "M 682 164 H 733" },
  ],
  groups: [
    { height: 224, label: "SURFACES", width: 204, x: 12, y: 16 },
    { height: 224, label: "CORE SERVER", width: 444, x: 256, y: 16 },
  ],
  mermaidFallback: [
    "flowchart LR",
    '  Creative["PealCreative Web App"] --> Api["HTTP API, Auth & Idempotency"]',
    '  ApiClients["PealAPI (SDK, CLI, MCP, REST)"] --> Api',
    '  Api --> Domain["Domain Aggregates & Runners"]',
    '  Domain --> Storage["Postgres + S3 Media Store"]',
    '  Domain --> Platforms["15 Social, Chat & Blog Connectors"]',
  ].join("\n"),
  nodes: [
    {
      eyebrow: "WEB APP",
      height: 82,
      id: "creative",
      label: "PealCreative",
      sublabel: ["Composer, calendar,", "inbox & video studio"],
      tone: "brand",
      width: 176,
      x: 26,
      y: 42,
    },
    {
      eyebrow: "DEVELOPERS",
      height: 82,
      id: "api-clients",
      label: "PealAPI",
      sublabel: ["REST, TS SDK, CLI,", "MCP & webhooks"],
      tone: "brand",
      width: 176,
      x: 26,
      y: 142,
    },
    {
      eyebrow: "INGRESS",
      height: 114,
      id: "gateway",
      label: "Public API & Auth",
      sublabel: ["OpenAPI 3.1, scopes,", "rate limits & idempotency"],
      tone: "neutral",
      width: 184,
      x: 274,
      y: 74,
    },
    {
      eyebrow: "DOMAIN",
      height: 114,
      id: "domain",
      label: "Aggregates & Runners",
      sublabel: ["Publishing, media, inbox,", "analytics, ads & webhooks"],
      tone: "neutral",
      width: 184,
      x: 498,
      y: 74,
    },
    {
      eyebrow: "STATE",
      height: 82,
      id: "storage",
      label: "Postgres & S3",
      sublabel: ["Event ledger, indexes", "& media object store"],
      tone: "success",
      width: 172,
      x: 736,
      y: 42,
    },
    {
      eyebrow: "DELIVERY",
      height: 82,
      id: "platforms",
      label: "Platform APIs",
      sublabel: ["15 social, chat &", "blog connectors"],
      tone: "success",
      width: 172,
      x: 736,
      y: 142,
    },
  ],
  variant: "platform-architecture",
  viewBox: "0 0 920 256",
};

export const postLifecycleDiagram: DiagramDefinition = {
  defaultCaption:
    "When a platform fails to confirm delivery, Peal checks read-only signals and marks the target unconfirmed instead of blindly reposting.",
  defaultTitle: "Post publishing & confirmation lifecycle",
  edges: [
    { d: "M 162 152 H 199" },
    { d: "M 354 152 H 391" },
    { d: "M 542 130 L 629 68", tone: "success" },
    { d: "M 542 152 H 629", tone: "warning" },
    { d: "M 542 174 L 629 220", tone: "danger" },
    {
      d: "M 702 126 V 97",
      dashed: true,
      label: "safe check",
      labelX: 754,
      labelY: 113,
      tone: "warning",
    },
  ],
  groups: [
    {
      height: 242,
      label: "TERMINAL / SETTLED TARGET STATES",
      width: 254,
      x: 614,
      y: 14,
    },
  ],
  mermaidFallback: [
    "stateDiagram-v2",
    "  [*] --> Draft",
    "  Draft --> Scheduled: Schedule / Approve",
    "  Scheduled --> Publishing: Due time reached",
    "  Publishing --> Published: Platform confirmed",
    "  Publishing --> Unconfirmed: Ambiguous response (never blind retry)",
    "  Publishing --> Failed: Terminal platform error",
  ].join("\n"),
  nodes: [
    {
      eyebrow: "1 · AUTHOR",
      height: 82,
      id: "draft",
      label: "Draft",
      sublabel: ["Per-channel copy", "& attached media"],
      tone: "neutral",
      width: 146,
      x: 16,
      y: 111,
    },
    {
      eyebrow: "2 · QUEUE",
      height: 82,
      id: "scheduled",
      label: "Scheduled",
      sublabel: ["TZ-aware schedule", "+ optional approval"],
      tone: "brand",
      width: 152,
      x: 202,
      y: 111,
    },
    {
      eyebrow: "3 · DISPATCH",
      height: 82,
      id: "publishing",
      label: "Publishing",
      sublabel: ["Per-target runner", "publish attempt"],
      tone: "brand",
      width: 148,
      x: 394,
      y: 111,
    },
    {
      height: 52,
      id: "published",
      label: "Published",
      sublabel: ["Confirmed permalink saved"],
      tone: "success",
      width: 218,
      x: 632,
      y: 42,
    },
    {
      height: 52,
      id: "unconfirmed",
      label: "Unconfirmed",
      sublabel: ["Ambiguous — manual check"],
      tone: "warning",
      width: 218,
      x: 632,
      y: 126,
    },
    {
      height: 52,
      id: "failed",
      label: "Failed",
      sublabel: ["Typed reason + safe retry"],
      tone: "danger",
      width: 218,
      x: 632,
      y: 194,
    },
  ],
  variant: "post-lifecycle",
  viewBox: "0 0 884 268",
};

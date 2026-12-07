// Shared definitions for Peal's zero-JS SVG <Diagram> component and its
// agent-facing Markdown serializer (`agents.markdownComponents` in
// `blume.config.ts`), so visual diagrams and `.md` / `llms-full.txt` mirrors
// stay in lockstep.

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
  readonly sublabel?: string | readonly string[];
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

export const diagramDefinitions: Readonly<
  Record<DiagramVariant, DiagramDefinition>
> = {
  "partner-multitenant": {
    defaultCaption:
      "Each customer workspace is isolated with its own channels, scoped credentials, connect links, webhooks, and usage meters.",
    defaultTitle: "Partner & multi-tenant isolation",
    edges: [
      {
        d: "M 190 124 H 323",
        label: "OAuth / API key",
        labelX: 258,
        labelY: 110,
      },
      { d: "M 540 92 H 665", label: "Workspace A", labelX: 594, labelY: 79 },
      { d: "M 540 160 H 665", label: "Workspace B", labelX: 594, labelY: 179 },
    ],
    groups: [
      {
        height: 212,
        label: "CUSTOMER WORKSPACES (ISOLATED)",
        width: 256,
        x: 648,
        y: 18,
      },
    ],
    mermaidFallback: [
      "flowchart LR",
      '  Host["Host app or agency"] -->|"OAuth / API key"| Peal["Peal API + Connect Links"]',
      '  Peal -->|"Workspace A"| WsA["Workspace A: channels, webhooks, meters"]',
      '  Peal -->|"Workspace B"| WsB["Workspace B: channels, webhooks, meters"]',
    ].join("\n"),
    nodes: [
      {
        eyebrow: "HOST APP",
        height: 88,
        id: "host",
        label: "Your product",
        sublabel: ["Backend, agency,", "or SaaS platform"],
        tone: "neutral",
        width: 174,
        x: 16,
        y: 80,
      },
      {
        eyebrow: "CONTROL PLANE",
        height: 112,
        id: "control",
        label: "Peal API & Auth",
        sublabel: ["Scoped keys, OAuth 2.1,", "and Connect Links"],
        tone: "brand",
        width: 214,
        x: 326,
        y: 68,
      },
      {
        eyebrow: "TENANT A",
        height: 74,
        id: "ws-a",
        label: "Workspace A",
        sublabel: ["Accounts, media,", "webhooks & quotas"],
        tone: "success",
        width: 216,
        x: 668,
        y: 50,
      },
      {
        eyebrow: "TENANT B",
        height: 74,
        id: "ws-b",
        label: "Workspace B",
        sublabel: ["Accounts, media,", "webhooks & quotas"],
        tone: "success",
        width: 216,
        x: 668,
        y: 140,
      },
    ],
    variant: "partner-multitenant",
    viewBox: "0 0 920 248",
  },
  "platform-architecture": {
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
  },
  "post-lifecycle": {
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
        sublabel: "Confirmed permalink saved",
        tone: "success",
        width: 218,
        x: 632,
        y: 42,
      },
      {
        height: 52,
        id: "unconfirmed",
        label: "Unconfirmed",
        sublabel: "Ambiguous — manual check",
        tone: "warning",
        width: 218,
        x: 632,
        y: 126,
      },
      {
        height: 52,
        id: "failed",
        label: "Failed",
        sublabel: "Typed reason + safe retry",
        tone: "danger",
        width: 218,
        x: 632,
        y: 194,
      },
    ],
    variant: "post-lifecycle",
    viewBox: "0 0 884 268",
  },
  "webhook-flow": {
    defaultCaption:
      "Webhook deliveries carry IDs and timestamps only (never post body text), signed with HMAC-SHA256 and retried with exponential backoff.",
    defaultTitle: "Webhook signing, delivery & retry pipeline",
    edges: [
      { d: "M 180 100 H 215" },
      { d: "M 396 100 H 431" },
      {
        d: "M 612 76 H 697",
        label: "2xx ACK",
        labelX: 654,
        labelY: 62,
        tone: "success",
      },
      {
        d: "M 612 124 H 697",
        dashed: true,
        label: "non-2xx",
        labelX: 654,
        labelY: 145,
        tone: "warning",
      },
    ],
    groups: [],
    mermaidFallback: [
      "flowchart LR",
      '  Event["Domain Fact (IDs only)"] --> Sign["Fanout & HMAC-SHA256 Sign"]',
      '  Sign --> Deliver["POST Receiver Endpoint"]',
      '  Deliver -->|"2xx ACK"| Recorded["Delivery Recorded"]',
      '  Deliver -->|"non-2xx / timeout"| Retry["Backoff Retry + Manual Resend"]',
    ].join("\n"),
    nodes: [
      {
        eyebrow: "1 · EVENT",
        height: 82,
        id: "fact",
        label: "Domain event",
        sublabel: ["IDs, states &", "timestamps only"],
        tone: "neutral",
        width: 164,
        x: 16,
        y: 59,
      },
      {
        eyebrow: "2 · SIGN",
        height: 82,
        id: "sign",
        label: "Outbox & HMAC",
        sublabel: ["Per-endpoint secret", "& HMAC headers"],
        tone: "brand",
        width: 178,
        x: 218,
        y: 59,
      },
      {
        eyebrow: "3 · DELIVER",
        height: 82,
        id: "deliver",
        label: "HTTPS POST",
        sublabel: ["Verify signature &", "dedupe eventId"],
        tone: "brand",
        width: 178,
        x: 434,
        y: 59,
      },
      {
        height: 60,
        id: "ack",
        label: "Delivered",
        sublabel: "Logged in delivery history",
        tone: "success",
        width: 184,
        x: 700,
        y: 28,
      },
      {
        height: 60,
        id: "retry",
        label: "Retry queue",
        sublabel: "Backoff + manual resend",
        tone: "warning",
        width: 184,
        x: 700,
        y: 110,
      },
    ],
    variant: "webhook-flow",
    viewBox: "0 0 900 198",
  },
};

export const isDiagramVariant = (value: string): value is DiagramVariant =>
  Object.hasOwn(diagramDefinitions, value);

/** Agent-facing Markdown representation used by `agents.markdownComponents`. */
export const diagramMarkdown = (props: {
  readonly caption?: string | undefined;
  readonly title?: string | undefined;
  readonly variant?: string | undefined;
}): string => {
  const variant =
    props.variant !== undefined && isDiagramVariant(props.variant)
      ? props.variant
      : "platform-architecture";

  const def = diagramDefinitions[variant];
  const heading = props.title ?? def.defaultTitle;
  const caption = props.caption ?? def.defaultCaption;

  return [
    `> **Diagram: ${heading}**`,
    `>`,
    `> ${caption}`,
    "",
    "```mermaid",
    def.mermaidFallback,
    "```",
  ].join("\n");
};

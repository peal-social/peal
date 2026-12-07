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
  readonly sublabel?: string;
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
        d: "M 190 120 H 250",
        label: "OAuth / API key",
        labelX: 220,
        labelY: 108,
      },
      { d: "M 450 92 H 520", label: "Workspace A", labelX: 485, labelY: 82 },
      { d: "M 450 148 H 520", label: "Workspace B", labelX: 485, labelY: 168 },
    ],
    groups: [
      {
        height: 204,
        label: "CUSTOMER WORKSPACES (ISOLATED)",
        width: 256,
        x: 504,
        y: 20,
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
        height: 84,
        id: "host",
        label: "Your product",
        sublabel: "Backend, agency, or SaaS",
        tone: "neutral",
        width: 170,
        x: 20,
        y: 78,
      },
      {
        eyebrow: "CONTROL PLANE",
        height: 112,
        id: "control",
        label: "Peal API & Auth",
        sublabel: "Scoped keys, OAuth 2.1, Connect Links",
        tone: "brand",
        width: 200,
        x: 250,
        y: 64,
      },
      {
        eyebrow: "TENANT A",
        height: 68,
        id: "ws-a",
        label: "Workspace A",
        sublabel: "Accounts, media, webhooks, quotas",
        tone: "success",
        width: 224,
        x: 520,
        y: 54,
      },
      {
        eyebrow: "TENANT B",
        height: 68,
        id: "ws-b",
        label: "Workspace B",
        sublabel: "Accounts, media, webhooks, quotas",
        tone: "success",
        width: 224,
        x: 520,
        y: 138,
      },
    ],
    variant: "partner-multitenant",
    viewBox: "0 0 780 244",
  },
  "platform-architecture": {
    defaultCaption:
      "PealCreative and PealAPI share one Effect-powered domain core, Postgres ledger, S3 media store, and 15 platform connectors.",
    defaultTitle: "Peal platform architecture",
    edges: [
      { d: "M 188 72 H 248" },
      { d: "M 188 168 H 248" },
      { d: "M 424 120 H 484" },
      { d: "M 656 90 H 704" },
      { d: "M 656 150 H 704" },
    ],
    groups: [
      { height: 208, label: "SURFACES", width: 192, x: 12, y: 16 },
      { height: 208, label: "CORE SERVER", width: 432, x: 236, y: 16 },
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
        height: 70,
        id: "creative",
        label: "PealCreative",
        sublabel: "Composer, calendar, inbox, studio",
        tone: "brand",
        width: 164,
        x: 24,
        y: 38,
      },
      {
        eyebrow: "DEVELOPERS",
        height: 70,
        id: "api-clients",
        label: "PealAPI",
        sublabel: "REST, TS SDK, CLI, MCP, webhooks",
        tone: "brand",
        width: 164,
        x: 24,
        y: 132,
      },
      {
        eyebrow: "INGRESS",
        height: 112,
        id: "gateway",
        label: "Public API & Auth",
        sublabel: "OpenAPI 3.1, scopes, rate limits, idempotency",
        tone: "neutral",
        width: 176,
        x: 248,
        y: 64,
      },
      {
        eyebrow: "DOMAIN",
        height: 112,
        id: "domain",
        label: "Aggregates & Runners",
        sublabel: "Publishing, media, inbox, analytics, ads, webhooks",
        tone: "neutral",
        width: 172,
        x: 484,
        y: 64,
      },
      {
        eyebrow: "STATE",
        height: 62,
        id: "storage",
        label: "Postgres & S3",
        sublabel: "Events, indexes, media",
        tone: "success",
        width: 156,
        x: 704,
        y: 54,
      },
      {
        eyebrow: "DELIVERY",
        height: 62,
        id: "platforms",
        label: "Platform APIs",
        sublabel: "15 social, chat & blog targets",
        tone: "success",
        width: 156,
        x: 704,
        y: 126,
      },
    ],
    variant: "platform-architecture",
    viewBox: "0 0 876 240",
  },
  "post-lifecycle": {
    defaultCaption:
      "When a platform fails to confirm delivery, Peal checks read-only signals and marks the target unconfirmed instead of blindly reposting.",
    defaultTitle: "Post publishing & confirmation lifecycle",
    edges: [
      { d: "M 134 114 H 184" },
      { d: "M 314 114 H 364" },
      { d: "M 494 94 L 560 56", tone: "success" },
      { d: "M 494 114 H 560", tone: "warning" },
      { d: "M 494 134 L 560 172", tone: "danger" },
      {
        d: "M 645 140 V 146",
        dashed: true,
        label: "safe check",
        labelX: 704,
        labelY: 146,
        tone: "warning",
      },
    ],
    groups: [
      {
        height: 214,
        label: "TERMINAL / SETTLED TARGET STATES",
        width: 224,
        x: 544,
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
        height: 68,
        id: "draft",
        label: "Draft",
        sublabel: "Per-channel copy & media",
        tone: "neutral",
        width: 118,
        x: 16,
        y: 80,
      },
      {
        eyebrow: "2 · QUEUE",
        height: 68,
        id: "scheduled",
        label: "Scheduled",
        sublabel: "TZ-aware + optional approval",
        tone: "brand",
        width: 130,
        x: 184,
        y: 80,
      },
      {
        eyebrow: "3 · DISPATCH",
        height: 68,
        id: "publishing",
        label: "Publishing",
        sublabel: "Per-target runner attempt",
        tone: "brand",
        width: 130,
        x: 364,
        y: 80,
      },
      {
        height: 52,
        id: "published",
        label: "Published",
        sublabel: "Confirmed permalink saved",
        tone: "success",
        width: 192,
        x: 560,
        y: 34,
      },
      {
        height: 52,
        id: "unconfirmed",
        label: "Unconfirmed",
        sublabel: "Ambiguous — manual check",
        tone: "warning",
        width: 192,
        x: 560,
        y: 96,
      },
      {
        height: 52,
        id: "failed",
        label: "Failed",
        sublabel: "Typed reason + safe retry",
        tone: "danger",
        width: 192,
        x: 560,
        y: 158,
      },
    ],
    variant: "post-lifecycle",
    viewBox: "0 0 784 242",
  },
  "webhook-flow": {
    defaultCaption:
      "Webhook deliveries carry IDs and timestamps only (never post body text), signed with HMAC-SHA256 and retried with exponential backoff.",
    defaultTitle: "Webhook signing, delivery & retry pipeline",
    edges: [
      { d: "M 164 98 H 214" },
      { d: "M 374 98 H 424" },
      {
        d: "M 594 84 H 644",
        label: "2xx ACK",
        labelX: 619,
        labelY: 74,
        tone: "success",
      },
      {
        d: "M 594 114 H 644",
        dashed: true,
        label: "non-2xx",
        labelX: 619,
        labelY: 132,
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
        height: 72,
        id: "fact",
        label: "Domain event",
        sublabel: "IDs, states & timestamps",
        tone: "neutral",
        width: 148,
        x: 16,
        y: 62,
      },
      {
        eyebrow: "2 · SIGN",
        height: 72,
        id: "sign",
        label: "Outbox & HMAC",
        sublabel: "Per-endpoint secret + headers",
        tone: "brand",
        width: 160,
        x: 214,
        y: 62,
      },
      {
        eyebrow: "3 · DELIVER",
        height: 72,
        id: "deliver",
        label: "HTTPS POST",
        sublabel: "Verify sig + dedupe eventId",
        tone: "brand",
        width: 170,
        x: 424,
        y: 62,
      },
      {
        height: 54,
        id: "ack",
        label: "Delivered",
        sublabel: "Logged in delivery history",
        tone: "success",
        width: 164,
        x: 644,
        y: 30,
      },
      {
        height: 54,
        id: "retry",
        label: "Retry queue",
        sublabel: "Backoff + manual resend",
        tone: "warning",
        width: 164,
        x: 644,
        y: 108,
      },
    ],
    variant: "webhook-flow",
    viewBox: "0 0 824 192",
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

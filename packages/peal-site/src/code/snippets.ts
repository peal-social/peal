import type { CodeGrammar } from "./highlight.ts";

// The code the home page shows. Code is not translated, so it lives here
// and not in messages.ts. Every request is the docs' API quickstart: one
// post sent now to two social accounts, with an Idempotency-Key. The
// TypeScript is written against the SDK generated from the contract
// (packages/peal-sdk), the curl against the contract's document, the
// command line against its help: test/snippets.test.ts checks each name
// against those files. The ids are made up and read as such.

export const workspaceId = "0190f3a0-0000-7000-8000-00000000a001";

export const socialAccountIds = [
  "0190f3a0-0000-7000-8000-00000000c001",
  "0190f3a0-0000-7000-8000-00000000c002",
] as const;

export const idempotencyKey = "5f0c2b7e-3d1a-4e58-9a6b-2c4d8e1f7a90";

export const postId = "0190f3a0-0000-7000-8000-00000000b001";

export const postText =
  "Our spring catalogue is out. Read it at https://example.com/spring";

const [first, second] = socialAccountIds;

/** The ways in a request is shown in, in the switcher's order. */
export const requestLanguages = ["curl", "cli", "typescript"] as const;

export type RequestLanguage = (typeof requestLanguages)[number];

export interface Snippet {
  readonly code: string;
  readonly filename: string;
  readonly grammar: CodeGrammar;
  readonly label: string;
}

const curl = `curl -X POST https://app.peal.social/api/v1/posts \\
  -H "Authorization: Bearer $PEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: ${idempotencyKey}" \\
  -d '{
    "content": {
      "parts": [{ "text": "${postText}" }]
    },
    "targets": [
      { "socialAccountId": "${first}" },
      { "socialAccountId": "${second}" }
    ],
    "schedule": { "type": "now" }
  }'`;

// The command line calls the publishing model's Api: the caller draws the
// post's and its targets' ids, and names its workspace.
const cli = `export PEAL_URL="https://app.peal.social"
export PEAL_API_KEY="peal_…"

peal publishing send-post --json '{
  "postId": "${postId}",
  "workspaceId": "${workspaceId}",
  "content": {
    "parts": [{ "text": "${postText}", "media": [], "delaySeconds": 0 }]
  },
  "targets": [
    { "targetId": "0190f3a0-0000-7000-8000-00000000d001", "socialAccountId": "${first}" },
    { "targetId": "0190f3a0-0000-7000-8000-00000000d002", "socialAccountId": "${second}" }
  ],
  "when": { "_tag": "Now", "timeZone": "Europe/Paris" },
  "queueId": null,
  "allowDuplicate": false
}' --command-id ${idempotencyKey}`;

const typescript = `import { createPeal, postsCreate } from "@peal-social/sdk";

const client = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });

const { data: post, error } = await postsCreate({
  client,
  headers: { "idempotency-key": "${idempotencyKey}" },
  body: {
    content: {
      parts: [{ text: "${postText}" }],
    },
    targets: [
      { socialAccountId: "${first}" },
      { socialAccountId: "${second}" },
    ],
    schedule: { type: "now" },
  },
});`;

export const publishSnippets: Readonly<Record<RequestLanguage, Snippet>> = {
  cli: {
    code: cli,
    filename: "peal publishing send-post",
    grammar: "bash",
    label: "CLI",
  },
  curl: {
    code: curl,
    filename: "POST /api/v1/posts",
    grammar: "bash",
    label: "curl",
  },
  typescript: {
    code: typescript,
    filename: "publish.ts",
    grammar: "typescript",
    label: "TypeScript",
  },
};

/** The post read back (`GET /api/v1/posts/{postId}`) once each social account has its result. */
export const publishResponse = JSON.stringify(
  {
    id: postId,
    status: "finished",
    result: "published",
    scheduledAt: "2026-11-16T08:00:00.000Z",
    timeZone: "Europe/Paris",
    content: { parts: [{ text: postText, media: [], delaySeconds: 0 }] },
    targets: socialAccountIds.map((socialAccountId, index) => ({
      id: `0190f3a0-0000-7000-8000-00000000d00${String(index + 1)}`,
      socialAccountId,
      options: null,
      status: "published",
      publishedAt: `2026-11-16T08:00:0${String(index + 2)}.000Z`,
      platformPostId: `11551234567890${String(index + 1)}`,
      permalink: `https://social.example/@peal_example/11551234567890${String(index + 1)}`,
      failureReason: null,
      failureCode: null,
      unconfirmedReason: null,
      liveParts: [],
      retryable: false,
      removedAt: null,
      editedAt: null,
    })),
    approval: null,
    authorId: null,
    revision: 2,
  },
  null,
  2
);

/** The command line's row: the request alone. */
export const cliRequest = cli;

// The MCP row: the configuration most MCP clients take for a remote
// server, as the docs' MCP page shows it. The client then signs in, in a
// browser.
export const mcpConfig = JSON.stringify(
  {
    mcpServers: {
      peal: { type: "http", url: "https://app.peal.social/api/mcp" },
    },
  },
  null,
  2
);

/** A post.published delivery, its body as the webhooks model writes it (Event/Body.ts). */
export const webhookPayload = JSON.stringify(
  {
    type: "post.published",
    data: {
      workspaceId,
      postId,
      socialAccountId: first,
      platform: "mastodon",
      targetId: "0190f3a0-0000-7000-8000-00000000d001",
      parts: { count: 1, live: 1 },
      round: 1,
      permalink: "https://social.example/@peal_example/115512345678901",
      publishedAt: "2026-11-16T08:00:02.000Z",
    },
    id: "0190f3a0-0000-7000-8000-00000000e001",
    timestamp: "2026-11-16T08:00:03.000Z",
    version: 1,
    workspaceExternalId: null,
  },
  null,
  2
);

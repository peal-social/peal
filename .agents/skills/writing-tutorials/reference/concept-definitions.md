# Peal Concept Definitions

When a Peal concept appears for the **first time** in a tutorial, include a concise 1-2 sentence definition linking to its canonical docs page. Do not repeat the definition in later steps of the same tutorial. Adapt wording minimally to fit the surrounding sentence.

---

## Workspaces

```mdx
A [workspace](/docs/concepts#workspace) holds one brand's or client's connected accounts, posts, media, ad accounts, teammates, and API keys. Each API key belongs to one workspace; calls that name it use an ID such as `ws_northstar`.
```

---

## Connections and Client Connect Links

```mdx
A [connection](/docs/concepts#connection) is one linked social account, such as a LinkedIn page or an Instagram profile, whose encrypted access token Peal renews automatically when the network allows (Bluesky uses an app password). When an agency needs a client to link accounts without creating a Peal login, an owner can send a time-limited [Client Connect Link](/docs/guides/client-connect-links) (7 days and 5 connections by default, up to 30 days via API; for single-use per-platform product onboarding, use [connect sessions](/docs/developers/customer-accounts)).
```

---

## Posts, Parts, and Targets

```mdx
In Peal, a [post](/docs/concepts#post-part-and-target) consists of one or more **parts** (multiple parts become a thread on X, Bluesky, and Threads) sent to one or more **targets** (connected accounts). Each target can override text, add a first comment, or set network-specific options, and each target succeeds or fails independently.
```

---

## Media Uploads

```mdx
[Media uploads](/docs/developers/upload-media) upload images (up to 50 MB), PDFs (up to 100 MB), or videos (up to 1 GB) with zero recompression: call `media.initiateUpload`, `PUT` the file to presigned storage (or use multipart upload above 90 MB), and call `media.completeUpload` (or use `media.fromUrl` for public HTTPS URLs) before adding the returned media ID to a post part's `mediaIds`.
```

---

## Review Batches

```mdx
A [review batch](/docs/guides/review-and-approval) holds up to 100 posts (in-review or draft) behind a private link that lasts 7 days by default (up to 30 days via `reviews.createBatch`). Clients open the link on desktop or mobile without signing in to approve or request changes, and Peal records the answer without automatically changing or scheduling the post.
```

---

## Ad Accounts and Change Sheets

```mdx
A [Change Sheet](/docs/guides/ads) is a proposed edit to a connected ad network campaign (Meta Ads, Google Ads, or TikTok Ads when configured), such as a budget adjustment, pause/resume, negative keyword, or boosted post, showing the current value, proposed value, and reason. Owners, editors, and AI agents can propose Change Sheets, and nothing applies on the ad network until a signed-in workspace owner approves it.
```

---

## Spend Caps and Live Verification

```mdx
Each connected ad account operates in its own native ISO-4217 currency with owner-configured daily caps and monthly ceilings in [Manage ads](/docs/guides/ads). After approval, Peal applies the change, verifies the live state on the ad network, and retains the previous value so an owner can roll it back.
```

---

## Webhooks and Standard Webhooks

```mdx
[Webhooks](/docs/developers/webhooks) push signed HTTP `POST` events to your server when posts publish, clients review a batch, or a connection needs attention. Peal signs deliveries using the Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`) and the endpoint's signing secret, stored as `PEAL_WEBHOOK_SECRET`, which you can verify with `peal.webhooks.constructEvent`.
```

---

## SSE Live Updates (`/watch`)

```mdx
[Live updates](/docs/developers/live-updates) stream workspace state over Server-Sent Events (`posts.watch`, `connections.watch`, `ads.watch`) so a server-proxied dashboard or script using an SDK or cURL receives status transitions immediately without polling (connect from your server rather than a browser so your API key stays private). Use webhooks instead for durable server-to-server background automation.
```

---

## MCP and Human-Only Boundaries

```mdx
Peal's [MCP server](/docs/mcp) (`https://api.peal.social/api/mcp`, or `<your-url>/api/mcp` when self-hosted) exposes workspace tools to AI clients such as Claude, Cursor, Codex, VS Code, Grok Bot, and Muse under the scopes its app requests or an owner sets on a Restricted API key. No MCP tool can approve ad changes, raise spend caps, connect accounts, manage billing, or delete a workspace (via the REST API, a `workspace:write` key can still connect Bluesky with an app password or create customer connect links). See [agent permissions](/docs/agents/permissions).
```

---

## 2-Container Self-Hosting

```mdx
[Self-hosted Peal](/docs/self-hosting) runs as two Docker Compose containers: the unified Peal app/server image (`ghcr.io/peal-social/peal`) and PostgreSQL 18 (`docker-compose.yaml`). Upgrades run `git pull && ./update.sh <X.Y.Z>` (without a leading `v`), which verifies the container's SLSA provenance with Cosign before pinning the digest in `.env`.
```

---

## Usage Guidelines

- Include a definition **only on first use** in the tutorial.
- Keep it to 1-2 sentences and link to the canonical `/docs/...` page rather than duplicating full reference tables.
- Always pair API or MCP tutorials that touch ads, YouTube, or TikTok Direct Post with the human-approval boundary note.

# Tutorial MDX Conventions

Tutorial-specific Astro 7 MDX structure and templates for Peal tutorials in `packages/site/src/content/docs/`. For general frontmatter schemas, `<CodeGroup>` vs `<CodeTabs>` syntax, `<Screenshot>` usage, internal links, and prose/snippet checks, see [writing-docs/reference/mdx-patterns.md](../../writing-docs/reference/mdx-patterns.md) and [writing-docs/reference/prose-and-checks.md](../../writing-docs/reference/prose-and-checks.md).

## Standard Tutorial Section Order

```text
[Opening 1-2 sentences stating the concrete outcome and prerequisites]

## <Main workflow heading>

<StepList>

### <Step 1 heading (plain Markdown, no "Step 1:" prefix)>
[Explanation, concept definition on first use, code/UI instructions, quick check]

### <Step 2 heading>
...

</StepList>

## <Edge cases, retries, or human-approval boundary (when relevant)>

## Next steps

<Cards>
  <Card title="..." href="/docs/..." icon="...">One-line summary.</Card>
</Cards>
```

## Opening Paragraph and Prerequisites Pattern

Keep the opening crisp and direct (no fluff or marketing intro):

```mdx
By the end of this guide you'll have uploaded an image, validated a multi-network post, and tracked its live status over Server-Sent Events. You need a workspace with at least one [connected account](/docs/guides/connect-accounts) and an [API key](/docs/developers/authentication) with `workspace:read`, `workspace:write`, and `workspace:publish`.
```

When the tutorial uses `https://api.peal.social`, add a short note for self-hosters once near the top:

```mdx
If you self-host Peal, replace `https://api.peal.social` with your own server address (set `PEAL_BASE_URL` for either SDK, or pass `baseUrl` in TypeScript or `base_url` in Python; set `PEAL_API_URL` for the CLI).
```

## StepList Pattern

`<StepList>` is injected automatically on all docs pages and numbers its direct `###` headings while preserving Markdown anchors, "On this page" TOC entries, and clean `.md` agent output:

````mdx
<StepList>

### Create an API key

A workspace owner opens **Settings > API Keys** and selects **Create API key**. Choose **Restricted** and tick `workspace:read`, `workspace:write`, and `workspace:publish`.

```bash
export PEAL_API_KEY="peal_sk_..."
export PEAL_WORKSPACE_ID="ws_northstar"
```

### Validate before scheduling

Run [`posts.validate`](/docs/api-reference/posts/validate) to catch character or media issues before creating a draft.

<CodeGroup>

```ts
import { PealClient } from "@peal-social/sdk";

const peal = new PealClient(); // reads PEAL_API_KEY

const { data } = await peal.posts.validate({
  parts: [{ text: "Our winter blend is back." }],
  targets: [{ targetId: "tgt_linkedin", platform: "linkedin" }],
});

console.log(data.issues);
```

```python
from peal_social import Peal

client = Peal()  # reads PEAL_API_KEY

result = client.posts.validate(
    parts=[{"text": "Our winter blend is back."}],
    targets=[{"target_id": "tgt_linkedin", "platform": "linkedin"}],
)

print(result.data.issues)
```

```bash
curl -X POST "https://api.peal.social/v1/posts/validate" \
  -H "Authorization: Bearer $PEAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "parts": [{ "text": "Our winter blend is back." }],
    "targets": [{ "targetId": "tgt_linkedin", "platform": "linkedin" }]
  }'
```

</CodeGroup>

An empty `issues` array means every target passed validation.

</StepList>
````

## Synthetic Northstar Fixtures

Use consistent synthetic values across tutorials (for `<CodeGroup>`, `<CodeTabs>` with `["..."].join("\n")` arrays and `id: "py"`, and `<Screenshot>` syntax, follow [writing-docs/reference/mdx-patterns.md](../../writing-docs/reference/mdx-patterns.md)):

- Workspace ID: `ws_northstar`
- Post IDs: `post_winter_blend`, `post_winter_menu`, `post_hello_world`
- Target IDs: `tgt_linkedin`, `tgt_x`, `tgt_tiktok`, `tgt_instagram`
- Connection IDs: `conn_li_northstar`, `conn_x_northstar`, `conn_tt_northstar`
- Media IDs: `med_winter`
- API key / webhook secret placeholders: `peal_sk_...`, `whsec_...`
- Example URLs: `https://example.com/...`

## Callouts for Boundaries and Safety

Use `<Callout>` (`note`, `tip`, `ai`, `warning`, `danger`) sparingly for real constraints:

```mdx
<Callout tone="ai" title="Human approval required">
  API keys and MCP agents can draft posts and propose ad Change Sheets. A
  signed-in workspace owner must approve ad changes and raise spend caps, and
  any signed-in person with `posts:review` (owner or approver) must approve
  YouTube and TikTok Direct Post uploads (scheduling the reviewed revision as a
  signed-in person also counts).
</Callout>
```

## Next Steps Section

End every tutorial with a `## Next steps` heading containing `<Cards>` linking to 2-4 relevant existing docs pages (every `href` must resolve under `packages/site/scripts/check-site-links.ts`):

```mdx
## Next steps

<Cards>
  <Card
    title="Receive webhooks"
    href="/docs/developers/webhooks"
    icon="webhook"
  >
    Verify Standard Webhooks on your server.
  </Card>
  <Card title="Handle errors" href="/docs/developers/errors" icon="circleAlert">
    What each error code means and how to recover.
  </Card>
</Cards>
```

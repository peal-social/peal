<p align="center">
  <a href="https://peal.social"><img src="https://raw.githubusercontent.com/peal-social/peal/main/.github/logo/peal-mark.svg" alt="Peal" width="64" height="64" /></a>
</p>

<h1 align="center">Peal TypeScript SDK</h1>

<p align="center">
  Schedule social media posts and manage Meta and Google Ads from TypeScript with the <a href="https://peal.social">Peal</a> API.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@peal-social/sdk?activeTab=versions"><img src="https://img.shields.io/npm/v/%40peal-social%2Fsdk/alpha" alt="npm version" /></a>
  <a href="https://github.com/peal-social/peal-typescript-sdk/actions/workflows/ci.yml"><img src="https://github.com/peal-social/peal-typescript-sdk/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="https://github.com/peal-social/peal-typescript-sdk/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0 license" /></a>
</p>

<p align="center">
  <a href="https://peal.social/docs/developers/typescript/">Docs</a> ·
  <a href="https://peal.social/docs/api-reference/">API reference</a> ·
  <a href="https://github.com/peal-social/peal-typescript-sdk/blob/main/reference.md">All methods</a> ·
  <a href="https://discord.gg/VBZ5pPT9ss">Discord</a>
</p>

Peal is the modern marketing infrastructure for teams and agents. With this SDK you can:

- publish to LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky from one post
- upload images, videos, and PDFs
- read post, account, and ad results
- propose changes to Meta Ads and Google Ads for an owner to approve
- receive signed webhooks when a post is published or fails

It has no runtime dependencies, and everything is typed.

## Install

```sh
npm install @peal-social/sdk@alpha
```

Keep the `@alpha` tag, because plain `@peal-social/sdk` still installs version 1, which only works with an API that Peal has removed.

It runs on Node.js 18 or later, Bun, Deno, and Cloudflare Workers. To verify webhooks on Node.js, use version 20 or later.

## Make your first call

A workspace owner creates the API key in Peal, under **Settings > API Keys**. For the examples below, give it the `workspace:read`, `workspace:write`, and `workspace:publish` scopes. Then set it as an environment variable:

```sh
export PEAL_API_KEY="peal_sk_..."
```

This prints your workspace ID and its connected accounts:

```ts
import { PealClient } from "@peal-social/sdk";

const peal = new PealClient(); // reads PEAL_API_KEY

const { data: usage } = await peal.billing.getUsage();
const view = await peal.connections.get(usage.workspaceId);

console.log(usage.workspaceId);

for (const [accountId, account] of Object.entries(view?.connections ?? {})) {
  console.log(accountId, account.platform, account.handle);
}
```

If no account is listed, [connect one](https://peal.social/docs/guides/connect-accounts/) in Peal first.

You can also pass the key yourself, with `new PealClient({ token })`. On Cloudflare Workers, pass it from your Worker's `env`. Use the SDK on your server only, because in a browser anyone could copy your key.

## Create and schedule a post

Use the workspace ID and account ID from the first call. This creates a draft, then schedules it for tomorrow:

```ts
import { PealClient } from "@peal-social/sdk";

const peal = new PealClient();
const workspaceId = "ws_northstar";
const postId = "post_winter_blend";

await peal.posts.create({
  input: {
    workspaceId,
    postId,
    idempotencyKey: postId,
    title: "Winter blend",
    parts: [{ text: "Our winter blend is back.", mediaIds: [] }],
    targets: [
      {
        targetId: "tgt_linkedin",
        platform: "linkedin",
        socialAccountId: "conn_li_northstar",
      },
    ],
  },
});

const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);

await peal.posts.schedule({
  input: {
    workspaceId,
    postId,
    scheduledAt: tomorrow.toISOString(),
    timeZone: "Europe/Paris",
  },
});
```

You choose the post's ID. If you create a second post with the same ID, Peal refuses it with `PostAlreadyExists`. `scheduledAt` is in UTC, and `timeZone` records the timezone you planned the post in.

`posts.create` saves the draft without checking it against each network's rules. Run `posts.validate` before you schedule:

```ts
const { data: check } = await peal.posts.validate({
  parts: [{ text: "Our winter blend is back." }],
  targets: [{ targetId: "tgt_linkedin", platform: "linkedin" }],
});

for (const issue of check.issues) {
  console.log(issue.platform, issue.code, issue.message);
}
```

[Publish posts](https://peal.social/docs/developers/publish-posts/) covers threads, different text per network, and first comments.

## Read your own writes

A write returns before every list has caught up. Pass the `stream` and `version` from its receipt to a read, and Peal waits until the result includes that write. This cancels the post you scheduled, then reads its status:

```ts
const receipt = await peal.posts.cancel({
  input: { workspaceId, postId: "post_winter_blend" },
});

const view = await peal.posts.get(workspaceId, {
  stream: receipt.stream,
  version: receipt.version,
});

console.log(view?.posts["post_winter_blend"]?.status);
```

## Upload media

Ask for an upload address, send the file to it, then finish the upload:

```ts
import { readFile } from "node:fs/promises";

const file = await readFile("winter.jpg");

const { data: upload } = await peal.media.initiateUpload({
  fileName: "winter.jpg",
  mimeType: "image/jpeg",
  byteSize: file.byteLength,
});

if (!upload.uploadUrl) {
  throw new Error("This file has to be sent in parts");
}

const sent = await fetch(upload.uploadUrl, {
  method: "PUT",
  headers: upload.headers ?? {},
  body: file,
});

if (!sent.ok) {
  throw new Error(`Storage refused the file: ${sent.status}`);
}

await peal.media.completeUpload(upload.mediaId, {});
```

Then put `upload.mediaId` in a post's `mediaIds`. Files over 90 MB are [sent in parts](https://peal.social/docs/developers/upload-media/#upload-a-large-file).

If the file already has a public HTTPS address, Peal can fetch it:

```ts
const { data: media } = await peal.media.fromUrl({
  fileName: "winter.jpg",
  sourceUrl: "https://cdn.example.com/winter.jpg",
});

console.log(media.mediaId);
```

## Verify webhooks

A workspace owner adds the endpoint in **Settings > Webhooks** and copies its signing secret. `constructEvent` checks that a request came from Peal and returns the event. Give it the raw body, before any JSON parsing:

```ts
import { PealClient, PealWebhookVerificationError } from "@peal-social/sdk";

const peal = new PealClient();

export async function POST(request: Request): Promise<Response> {
  try {
    const event = await peal.webhooks.constructEvent(
      await request.text(),
      request.headers,
      process.env.PEAL_WEBHOOK_SECRET ?? ""
    );

    if (event.type === "post.failed") {
      console.log("Failed post:", event.data.postId);
    }

    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof PealWebhookVerificationError) {
      return new Response(null, { status: 400 });
    }

    throw error;
  }
}
```

It throws `PealWebhookVerificationError` when the signature is wrong or the request is more than five minutes old. The same event can arrive more than once, so skip a `webhook-id` header you've already handled. [All events](https://peal.social/docs/developers/webhooks/)

## Handle errors

A `4xx` or `5xx` response throws a `PealError`. Common statuses have their own class, such as `Peal.ForbiddenError`, and a request that takes too long throws `PealTimeoutError`. Both extend `PealError`, so check for them first:

```ts
import { Peal, PealError, PealTimeoutError } from "@peal-social/sdk";

try {
  await peal.posts.get(workspaceId);
} catch (error) {
  if (error instanceof Peal.ForbiddenError) {
    console.error("The key isn't allowed to do this", error.body);
  } else if (error instanceof PealTimeoutError) {
    console.error("Peal didn't answer in time");
  } else if (error instanceof PealError) {
    console.error(error.statusCode, error.body);
  } else {
    throw error;
  }
}
```

`error.body` names the problem. [What each error means](https://peal.social/docs/developers/errors/)

## Retries, timeouts, and cancellation

When Peal is busy or has a temporary problem (`408`, `429`, or `5xx`), the SDK tries again up to twice, and waits as long as Peal asks. Timeouts and dropped connections are yours to retry.

A request times out after 60 seconds. You can change both settings for the whole client, or for one call:

```ts
const patient = new PealClient({ maxRetries: 4, timeoutInSeconds: 120 });

await patient.posts.get(
  workspaceId,
  {},
  { maxRetries: 0, abortSignal: AbortSignal.timeout(10_000) }
);
```

When you send a write again, give it a `commandId`. Peal applies the same `commandId` with the same input once:

```ts
const scheduledAt = tomorrow.toISOString(); // keep this value when you retry

await peal.posts.schedule({
  commandId: "schedule_winter_blend_1",
  input: {
    workspaceId,
    postId: "post_winter_blend",
    scheduledAt,
    timeZone: "Europe/Paris",
  },
});
```

A few methods, such as `media.fromUrl`, take an `Idempotency-Key` header instead. [More about safe retries](https://peal.social/docs/developers/requests-and-retries/#retry-without-doing-it-twice)

## Page through a list

Lists such as `profiles.list` return one page at a time:

```ts
let cursor: string | undefined;

do {
  const page = await peal.profiles.list({ cursor, limit: 100 });

  for (const profile of page.data) {
    console.log(profile.id, profile.displayName);
  }

  cursor = page.pagination.nextCursor ?? undefined;
} while (cursor !== undefined);
```

Views such as `posts.get` and `connections.get` return everything in one response.

## Stream changes

`posts.watch`, `connections.watch`, and `ads.watch` send the full state now and each time it changes:

```ts
const stream = await peal.posts.watch(workspaceId);

for await (const event of stream) {
  const post = event.state?.posts["post_winter_blend"];

  if (post?.status === "published") {
    console.log("It's live");
    break;
  }
}
```

The SDK doesn't reconnect when the connection drops, so open a new stream. For a background job, [webhooks](#verify-webhooks) are simpler.

## Read the raw response

```ts
const { data, rawResponse } = await peal.posts
  .get(workspaceId)
  .withRawResponse();

console.log(rawResponse.status, rawResponse.headers.get("content-type"));
console.log(Object.keys(data?.posts ?? {}).length);
```

## Use a self-hosted server

Set `PEAL_BASE_URL`, or pass the address of [your server](https://peal.social/docs/self-hosting/):

```ts
const selfHosted = new PealClient({ baseUrl: "https://peal.example.com" });
```

## What needs a person

Some decisions stay with people, so these calls return a `403` when you use an API key:

- approving, rejecting, or rolling back an ad change
- approving a post
- scheduling a YouTube post, or a TikTok post that isn't sent as a draft, before someone approves it
- inviting members, creating API keys, adding webhooks, and changing billing

From your code, you can propose an ad change with `ads.proposeChange` or send a post for approval with `posts.submitForReview`. Someone then decides in Peal. [See the full list](https://peal.social/docs/agents/permissions/#what-always-needs-a-person)

## Get help

- Ask in [Discussions](https://github.com/peal-social/peal/discussions) or on [Discord](https://discord.gg/VBZ5pPT9ss)
- Report a bug in [this SDK's issues](https://github.com/peal-social/peal-typescript-sdk/issues), without your API key
- Report a security problem privately to [security@peal.social](mailto:security@peal.social)

## Contributing

Bug reports and fixes are welcome. [Fern](https://buildwithfern.com) generates most of this code from Peal's API, so a fix usually belongs in [peal-social/peal](https://github.com/peal-social/peal), where the API lives. Edits to generated files here are overwritten.

The hand-written files, such as the webhook checks and this README, are listed in `.fernignore`. Change them here and in [`fern/custom/typescript`](https://github.com/peal-social/peal/tree/main/packages/sdk/fern/custom/typescript), which keeps the originals.

```sh
pnpm install
pnpm build
pnpm test
```

## License

[Apache-2.0](https://github.com/peal-social/peal-typescript-sdk/blob/main/LICENSE), so you can use it in closed-source products. The Peal server is a separate project under AGPL-3.0-only.

# @peal-social/sdk

```sh
npm install @peal-social/sdk
```

Peal's TypeScript SDK: a typed client of the public HTTP API, with one function per operation (`postsCreate`, `mediaCreate`, `socialAccountsList`…) and the types of what each sends and answers.

```ts
import { createPeal, postsCreate } from "@peal-social/sdk";

const client = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });

const { data, error } = await postsCreate({
  client,
  headers: { "idempotency-key": crypto.randomUUID() },
  body: {
    content: { parts: [{ text: "Hello from the SDK" }] },
    targets: [{ socialAccountId: "<social account id>" }],
    schedule: { type: "nextSlot", queueId: "<queue id>" },
  },
});
```

An error comes back as `error`, in the API's envelope (`_tag`, `code`, `message`, `requestId`); pass `throwOnError: true` to a call to have it thrown instead. A self-hosted server passes its own `baseUrl` to `createPeal`.

## How it is made

`src/generated/` is written by [hey api](https://heyapi.dev) from the public API's OpenAPI document, `packages/peal-contract/out/openapi.json`, and is never edited by hand. The Fetch client is bundled into it, so the SDK has no runtime dependency.

```sh
bun nx run peal-sdk:generate
```

This writes the document again first (`peal-contract:generate`), then the SDK, and records the document's SHA-256 in `src/generated/openapi.sha256`. The package's tests, and CI's plan, fail while the document changed and the SDK was not generated again. The generator runs on TypeScript 6, whose compiler API it uses; the rest of the workspace is on TypeScript 7.

`packages/peal-server/test/Sdk.test.ts` calls a server listening on a local port through the SDK.

Its releases and what changed in each are in [`CHANGELOG.md`](CHANGELOG.md).

## Links & Resources

- [Peal TypeScript SDK overview](https://peal.social/sdk/)
- [SDK documentation](https://docs.peal.social/peal-api/sdks) · [API reference](https://docs.peal.social/reference)
- [2026 Platform Specs & API Limits](https://peal.social/platform-specs/) · [All supported platforms](https://peal.social/platforms/)
- [Pricing](https://peal.social/pricing/) (first 2 connected accounts free, no credit card; or self-host the AGPL-3.0 server)
- [OpenAPI 3.1 specification](https://peal.social/openapi.json) · [llms.txt](https://peal.social/llms.txt)

Apache-2.0, in `LICENSE`, with its `NOTICE`. It depends on no other package of the workspace.

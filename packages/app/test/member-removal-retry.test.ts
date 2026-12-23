import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { removeMemberRpc } from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";

const RpcRequestLine = Schema.fromJsonString(
  Schema.Struct({ id: Schema.Union([Schema.String, Schema.Finite]) }),
);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const ndjson = (id: string | number, exit: Schema.JsonObject) =>
  new Response(`${encodeJson({ _tag: "Exit", exit, requestId: id })}\n`, {
    headers: { "content-type": "application/ndjson" },
  });

const STUBBED = ["fetch", "location", "window"] as const;
const originals = STUBBED.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);
const stub = <A>(name: (typeof STUBBED)[number], value: A) => {
  Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });
};

/** Answers each `/rpc` request with the next reply, and counts them. */
const serve = (replies: ReadonlyArray<(id: string | number) => Response>) => {
  const sent = { count: 0 };
  stub("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = await new Request(input, init).text();
    const reply = replies[sent.count];
    sent.count += 1;
    assert.isDefined(reply);

    return reply(Schema.decodeSync(RpcRequestLine)(body.trim()).id);
  });

  return sent;
};

const syncFailed = () =>
  new Response(encodeJson({ error: "DomainSyncError" }), {
    headers: { "content-type": "application/json" },
    status: 500,
  });
const removed = (id: string | number) =>
  ndjson(id, {
    _tag: "Success",
    value: { commits: [], events: [], reply: null, stream: "Workspace/ws_1", version: 3 },
  });
const refused = (id: string | number) =>
  ndjson(id, {
    _tag: "Failure",
    cause: [{ _tag: "Fail", error: { _tag: "LastOwnerRequired" } }],
  });

describe("removing a member from the web app", () => {
  beforeEach(() => {
    const location = {
      href: "https://app.peal.example/northstar/settings/members",
      origin: "https://app.peal.example",
      pathname: "/northstar/settings/members",
      protocol: "https:",
      search: "",
    };
    stub("window", { location });
    stub("location", location);
    resetRuntimeConfig();
  });
  afterEach(() => {
    for (const [name, original] of originals) {
      Object.defineProperty(
        globalThis,
        name,
        original ?? { configurable: true, value: undefined, writable: true },
      );
    }
    resetRuntimeConfig();
  });

  it("tries again when the server saved the removal but could not finish it", async () => {
    const sent = serve([syncFailed, removed]);

    const result = await removeMemberRpc("ws_1", "usr_1");

    assert.isTrue(result.ok);
    assert.strictEqual(sent.count, 2);
  });

  it("does not repeat a removal the server refused", async () => {
    const sent = serve([refused]);

    const result = await removeMemberRpc("ws_1", "usr_1");

    assert.isFalse(result.ok);
    assert.strictEqual(sent.count, 1);
  });
});

import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import {
  acceptInvitationRpc,
  changeMemberRoleRpc,
  disconnectAdAccountRpc,
  disconnectSocialAccountRpc,
  removeMemberRpc,
  revokeConnectLinkRpc,
  revokeReviewBatchRpc,
  revokeWebhookEndpointRpc,
  rotateWebhookEndpointRpc,
} from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";

const RpcRequestLine = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.Union([Schema.String, Schema.Finite]),
    payload: Schema.Struct({ commandId: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
    tag: Schema.String,
  }),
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

type RpcRequest = typeof RpcRequestLine.Type;

/** Answers each `/rpc` request with the next reply, and keeps the requests. */
const serve = (replies: ReadonlyArray<(id: string | number) => Response>) => {
  const sent: RpcRequest[] = [];
  stub("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = await new Request(input, init).text();
    const reply = replies[sent.length];
    const request = Schema.decodeSync(RpcRequestLine)(body.trim());
    sent.push(request);
    assert.isDefined(reply);

    return reply(request.id);
  });

  return sent;
};

const syncFailed = () =>
  new Response(encodeJson({ error: "DomainSyncError" }), {
    headers: { "content-type": "application/json" },
    status: 500,
  });

const acceptedWith = (reply: Schema.Json) => (id: string | number) =>
  ndjson(id, {
    _tag: "Success",
    value: { commits: [], events: [], reply, stream: "Workspace/ws_1", version: 3 },
  });

const accepted = acceptedWith(null);

const refused = (id: string | number) =>
  ndjson(id, {
    _tag: "Failure",
    cause: [{ _tag: "Fail", error: { _tag: "LastOwnerRequired" } }],
  });

const accept = () =>
  acceptInvitationRpc({
    email: "guest@peal.example",
    invitationId: "inv_1",
    userId: "usr_1",
    workspaceId: "ws_1",
  });

const accessChanges = [
  ["AcceptInvitation", accept],
  ["ChangeMemberRole", () => changeMemberRoleRpc("ws_1", { role: "approver", userId: "usr_1" })],
  ["RemoveMember", () => removeMemberRpc("ws_1", "usr_1")],
  ["RevokeWebhookEndpoint", () => revokeWebhookEndpointRpc("ws_1", "wh_1")],
  ["RevokeConnectLink", () => revokeConnectLinkRpc("ws_1", "cl_1")],
  ["RevokeReviewBatch", () => revokeReviewBatchRpc("ws_1", "rvb_1")],
  ["DisconnectSocialAccount", () => disconnectSocialAccountRpc("ws_1", "sa_1")],
  ["DisconnectAdAccount", () => disconnectAdAccountRpc("ws_1", "ad_1")],
] as const;

describe("changing who has access from the web app", () => {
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

  for (const [command, change] of accessChanges) {
    it(`sends the same ${command} again when the server saved it but could not finish it`, async () => {
      const sent = serve([syncFailed, accepted]);

      const result = await change();

      assert.isTrue(result.ok);
      assert.deepEqual(
        sent.map(({ tag }) => tag),
        [command, command],
      );
      assert.isString(sent[0]?.payload.commandId);
      assert.strictEqual(sent[1]?.payload.commandId, sent[0]?.payload.commandId);
    });
  }

  it("does the same for the old endpoint when a webhook secret is rotated", async () => {
    const sent = serve([acceptedWith({ endpointId: "wh_new" }), syncFailed, accepted]);

    const result = await rotateWebhookEndpointRpc({
      events: ["post.published"],
      oldEndpointId: "wh_old",
      url: "https://hooks.peal.example/in",
      workspaceId: "ws_1",
    });

    assert.isTrue(result.ok);
    assert.isTrue(result.ok && result.data.oldEndpointRevoked);
    assert.deepEqual(
      sent.map(({ tag }) => tag),
      ["RegisterWebhookEndpoint", "RevokeWebhookEndpoint", "RevokeWebhookEndpoint"],
    );
  });

  it("still hands over the new webhook secret, and says so when the old endpoint stays", async () => {
    serve([acceptedWith({ endpointId: "wh_new" }), refused]);

    const result = await rotateWebhookEndpointRpc({
      events: ["post.published"],
      oldEndpointId: "wh_old",
      url: "https://hooks.peal.example/in",
      workspaceId: "ws_1",
    });

    assert.isTrue(result.ok);
    assert.isTrue(result.ok && result.data.secret.length > 0);
    assert.isFalse(result.ok && result.data.oldEndpointRevoked);
  });

  it("accepts one invitation under one id, however often the button is pressed", async () => {
    const sent = serve([accepted, accepted]);

    await accept();
    await accept();

    assert.strictEqual(sent[1]?.payload.commandId, sent[0]?.payload.commandId);
  });

  it("gives each removal its own id", async () => {
    const sent = serve([accepted, accepted]);

    await removeMemberRpc("ws_1", "usr_1");
    await removeMemberRpc("ws_1", "usr_1");

    assert.notStrictEqual(sent[1]?.payload.commandId, sent[0]?.payload.commandId);
  });

  it("does not repeat a removal the server refused", async () => {
    const sent = serve([refused]);

    const result = await removeMemberRpc("ws_1", "usr_1");

    assert.isFalse(result.ok);
    assert.strictEqual(sent.length, 1);
  });
});

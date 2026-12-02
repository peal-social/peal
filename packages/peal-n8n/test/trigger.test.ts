import type { IDataObject } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import type { EndpointHooks } from "../nodes/PealTrigger/lifecycle";
import {
  createEndpoint,
  deleteEndpoint,
  endpointExists,
} from "../nodes/PealTrigger/lifecycle";
import { pathOf } from "../nodes/shared/routes";

// The trigger's endpoint against Peal's webhook routes: each request is
// recorded and answered as the routes answer it. Every value is synthetic.

const hookUrl = "https://n8n.example/webhook/synthetic/webhook";

interface Recorded {
  readonly body?: IDataObject;
  readonly method: string;
  readonly path: string;
}

type Answer = (request: Recorded) => IDataObject;

const hooksWith = (data: IDataObject, answer: Answer) => {
  const requests: Recorded[] = [];

  const hooks: EndpointHooks = {
    apiError: (details) =>
      Object.assign(new Error("Peal refused the request"), { details }),
    data,
    eventTypes: ["post.published", "post.failed"],
    request: async (call, read) => {
      const path = pathOf(call.call, call.parameters);
      const { method } = call.call;

      const request: Recorded =
        call.body === undefined
          ? { method, path }
          : { body: call.body, method, path };

      requests.push(request);

      return await Promise.resolve(read(answer(request)));
    },
    socialAccountIds: ["acc_synthetic"],
    url: hookUrl,
    workflowName: "Synthetic workflow",
  };

  return { hooks, requests };
};

const stored = { endpointId: "wh_synthetic", secret: "whsec_synthetic_old" };

const endpoint = {
  eventTypes: ["post.failed", "post.published"],
  id: "wh_synthetic",
  socialAccountIds: ["acc_synthetic"],
  status: "enabled",
  url: hookUrl,
};

const created = {
  secret: "whsec_synthetic_new",
  webhook: { ...endpoint, id: "wh_new" },
};

const notFound = (): never => {
  throw Object.assign(new Error("Not found"), { httpCode: "404" });
};

describe("the trigger's endpoint", () => {
  it("is created for the events and the social accounts, and its secret kept", async () => {
    const data: IDataObject = {};
    const { hooks, requests } = hooksWith(data, () => created);

    await expect(createEndpoint(hooks)).resolves.toBeTruthy();
    expect(requests).toStrictEqual([
      {
        body: {
          description: "n8n: Synthetic workflow",
          eventTypes: ["post.published", "post.failed"],
          socialAccountIds: ["acc_synthetic"],
          url: hookUrl,
        },
        method: "POST",
        path: "/webhooks",
      },
    ]);
    expect(data).toStrictEqual({
      endpointId: "wh_new",
      secret: "whsec_synthetic_new",
    });
  });

  it("replaces the endpoint the node kept, gone from Peal or not", async () => {
    const data: IDataObject = { ...stored };

    const { hooks, requests } = hooksWith(data, (request) =>
      request.method === "DELETE" ? notFound() : created
    );

    await expect(createEndpoint(hooks)).resolves.toBeTruthy();
    expect(
      requests.map((request) => `${request.method} ${request.path}`)
    ).toStrictEqual(["DELETE /webhooks/wh_synthetic", "POST /webhooks"]);
    expect(data).toStrictEqual({
      endpointId: "wh_new",
      secret: "whsec_synthetic_new",
    });
  });

  it("exists while Peal has it, enabled, with the node's settings", async () => {
    const { hooks, requests } = hooksWith({ ...stored }, () => endpoint);

    await expect(endpointExists(hooks)).resolves.toBeTruthy();
    expect(requests).toStrictEqual([
      { method: "GET", path: "/webhooks/wh_synthetic" },
    ]);
  });

  it("does not exist once Peal disabled it, or its settings changed", async () => {
    const disabled = hooksWith({ ...stored }, () => ({
      ...endpoint,
      status: "disabled",
    }));

    const otherEvents = hooksWith({ ...stored }, () => ({
      ...endpoint,
      eventTypes: ["post.published"],
    }));

    const otherAccounts = hooksWith({ ...stored }, () => ({
      ...endpoint,
      socialAccountIds: [],
    }));

    await expect(endpointExists(disabled.hooks)).resolves.toBeFalsy();
    await expect(endpointExists(otherEvents.hooks)).resolves.toBeFalsy();
    await expect(endpointExists(otherAccounts.hooks)).resolves.toBeFalsy();
  });

  it("does not exist when Peal answers 404, or the node kept none", async () => {
    const gone = hooksWith({ ...stored }, notFound);
    const none = hooksWith({}, () => endpoint);

    await expect(endpointExists(gone.hooks)).resolves.toBeFalsy();
    await expect(endpointExists(none.hooks)).resolves.toBeFalsy();
    expect(none.requests).toStrictEqual([]);
  });

  it("is deleted and its secret forgotten, even when Peal has it no more", async () => {
    const data: IDataObject = { ...stored };
    const { hooks, requests } = hooksWith(data, notFound);

    await deleteEndpoint(hooks);

    expect(requests).toStrictEqual([
      { method: "DELETE", path: "/webhooks/wh_synthetic" },
    ]);
    expect(data).toStrictEqual({});
  });

  it("reports another error as n8n shows it", async () => {
    const { hooks } = hooksWith({ ...stored }, () => {
      throw Object.assign(new Error("Forbidden"), { httpCode: "403" });
    });

    await expect(endpointExists(hooks)).rejects.toMatchObject({
      details: { httpCode: "403" },
    });
    await expect(deleteEndpoint(hooks)).rejects.toMatchObject({
      details: { httpCode: "403" },
    });
  });
});

import type { IDataObject } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import type { EndpointHooks } from "../nodes/PealTrigger/lifecycle";
import {
  createEndpoint,
  deleteEndpoint,
  endpointExists,
  sameUrl,
} from "../nodes/PealTrigger/lifecycle";
import { textIn } from "../nodes/shared/parse";
import { pathOf } from "../nodes/shared/routes";

// The trigger's endpoint against Peal's webhook routes: each request is
// recorded and answered as the routes answer it. Every value is synthetic.

const hookUrl = "https://n8n.example/webhook/synthetic/webhook";

interface Recorded {
  readonly body?: IDataObject;
  readonly method: string;
  readonly path: string;
  readonly qs?: IDataObject;
}

/** A request while the fake records it, before it is kept as Recorded. */
interface Recording {
  body?: IDataObject;
  method: string;
  path: string;
  qs?: IDataObject;
}

type Answer = (request: Recorded) => IDataObject;

const hooksWith = (data: IDataObject, answer: Answer) => {
  const requests: Recorded[] = [];

  const hooks: EndpointHooks = {
    apiError: (details) =>
      Object.assign(new Error(textIn(details, "message") ?? "Peal refused"), {
        details,
      }),
    data,
    eventTypes: ["post.published", "post.failed"],
    request: async (call, read) => {
      const request: Recording = {
        method: call.call.method,
        path: pathOf(call.call, call.parameters),
      };

      if (call.body !== undefined) {
        request.body = call.body;
      }

      if (call.qs !== undefined) {
        request.qs = call.qs;
      }

      requests.push(request);

      return await Promise.resolve(read(answer(request)));
    },
    socialAccountIds: ["acc_synthetic"],
    url: hookUrl,
    workflowName: "Synthetic workflow",
  };

  return { hooks, requests };
};

const linesOf = (requests: readonly Recorded[]): string[] =>
  requests.map((request) => `${request.method} ${request.path}`);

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

const emptyList = { items: [], nextCursor: null };

const notFound = (): never => {
  throw Object.assign(new Error("Not found"), { httpCode: "404" });
};

/** Peal's webhook routes, with the list given and every deletion answered. */
const routes =
  (list: (request: Recorded) => IDataObject, onDelete: Answer = () => ({})) =>
  (request: Recorded): IDataObject => {
    if (request.method === "GET" && request.path === "/webhooks") {
      return list(request);
    }

    if (request.method === "DELETE") {
      return onDelete(request);
    }

    return created;
  };

describe("the trigger's endpoint", () => {
  it("is created for the events and the social accounts, and its secret kept", async () => {
    const data: IDataObject = {};

    const { hooks, requests } = hooksWith(
      data,
      routes(() => emptyList)
    );

    await expect(createEndpoint(hooks)).resolves.toBeTruthy();
    expect(requests).toStrictEqual([
      { method: "GET", path: "/webhooks", qs: { limit: "100" } },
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

    const { hooks, requests } = hooksWith(
      data,
      routes(() => emptyList, notFound)
    );

    await expect(createEndpoint(hooks)).resolves.toBeTruthy();
    expect(linesOf(requests)).toStrictEqual([
      "GET /webhooks",
      "DELETE /webhooks/wh_synthetic",
      "POST /webhooks",
    ]);
    expect(data).toStrictEqual({
      endpointId: "wh_new",
      secret: "whsec_synthetic_new",
    });
  });

  it("deletes every endpoint sending to the node's address, on every page, before creating one", async () => {
    const { hooks, requests } = hooksWith(
      {},
      routes((request) =>
        request.qs?.cursor === undefined
          ? {
              items: [
                {
                  id: "wh_lost",
                  url: "https://N8N.example/webhook/synthetic/webhook",
                },
                { id: "wh_other", url: "https://n8n.example/webhook/other" },
              ],
              nextCursor: "cursor_synthetic",
            }
          : { items: [{ id: "wh_crashed", url: hookUrl }], nextCursor: null }
      )
    );

    await createEndpoint(hooks);

    expect(linesOf(requests)).toStrictEqual([
      "GET /webhooks",
      "GET /webhooks",
      "DELETE /webhooks/wh_lost",
      "DELETE /webhooks/wh_crashed",
      "POST /webhooks",
    ]);
    expect(requests[1]?.qs).toStrictEqual({
      cursor: "cursor_synthetic",
      limit: "100",
    });
  });

  it("deletes only the endpoint it kept on deactivation, and forgets the secret", async () => {
    const data: IDataObject = { ...stored };

    const { hooks, requests } = hooksWith(
      data,
      routes(
        () => ({
          items: [
            { id: "wh_synthetic", url: hookUrl },
            { id: "wh_other_workflow", url: hookUrl },
          ],
          nextCursor: null,
        }),
        notFound
      )
    );

    await deleteEndpoint(hooks);

    expect(linesOf(requests)).toStrictEqual(["DELETE /webhooks/wh_synthetic"]);
    expect(data).toStrictEqual({});
  });

  it("leaves another workflow's endpoint at the same address when deactivated with nothing kept", async () => {
    // n8n may call delete for a copied workflow whose address it refused,
    // with empty static data: the original's endpoint must stay.
    const { hooks, requests } = hooksWith(
      {},
      routes(() => ({
        items: [{ id: "wh_original", url: hookUrl }],
        nextCursor: null,
      }))
    );

    await deleteEndpoint(hooks);

    expect(requests).toStrictEqual([]);
  });

  it("fails when Peal's answer holds no endpoint or no secret, and keeps nothing", async () => {
    const data: IDataObject = {};

    const { hooks } = hooksWith(data, (request) =>
      request.method === "GET"
        ? emptyList
        : { secret: "", webhook: { id: "wh_new" } }
    );

    await expect(createEndpoint(hooks)).rejects.toThrow("its secret");
    expect(data).toStrictEqual({});
  });

  it("exists while Peal has it, enabled, with the node's settings", async () => {
    const { hooks, requests } = hooksWith({ ...stored }, () => ({
      ...endpoint,
      url: "https://N8N.example:443/webhook/synthetic/webhook",
    }));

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

    const otherUrl = hooksWith({ ...stored }, () => ({
      ...endpoint,
      url: "https://n8n.example/webhook/other",
    }));

    await expect(endpointExists(disabled.hooks)).resolves.toBeFalsy();
    await expect(endpointExists(otherEvents.hooks)).resolves.toBeFalsy();
    await expect(endpointExists(otherAccounts.hooks)).resolves.toBeFalsy();
    await expect(endpointExists(otherUrl.hooks)).resolves.toBeFalsy();
  });

  it("does not exist when Peal answers 404, or the node kept none or no secret", async () => {
    const gone = hooksWith({ ...stored }, notFound);
    const none = hooksWith({}, () => endpoint);

    const noSecret = hooksWith(
      { endpointId: "wh_synthetic", secret: "" },
      () => endpoint
    );

    await expect(endpointExists(gone.hooks)).resolves.toBeFalsy();
    await expect(endpointExists(none.hooks)).resolves.toBeFalsy();
    await expect(endpointExists(noSecret.hooks)).resolves.toBeFalsy();
    expect(none.requests).toStrictEqual([]);
    expect(noSecret.requests).toStrictEqual([]);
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
    await expect(createEndpoint(hooks)).rejects.toMatchObject({
      details: { httpCode: "403" },
    });
  });
});

describe("the node's address", () => {
  it("is the same however its host's case or default port is written", () => {
    expect(
      sameUrl(hookUrl, "https://N8N.EXAMPLE:443/webhook/synthetic/webhook")
    ).toBeTruthy();
    expect(sameUrl(hookUrl, `${hookUrl}/`)).toBeFalsy();
    expect(sameUrl("not an address", "not an address")).toBeTruthy();
  });
});

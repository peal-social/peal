import type {
  IHookFunctions,
  INodeType,
  INodeTypeDescription,
  IWebhookFunctions,
  IWebhookResponseData,
} from "n8n-workflow";
import { NodeApiError, NodeConnectionTypes } from "n8n-workflow";

import {
  credentialName,
  getEventTypes,
  getSocialAccounts,
  pealRequest,
} from "../shared/api";
import { asStrings, headerIn, readStoredEndpoint } from "../shared/parse";
import type { SignedDelivery } from "../shared/signature";
import { verify } from "../shared/signature";
import type { EndpointHooks } from "./lifecycle";
import { createEndpoint, deleteEndpoint, endpointExists } from "./lifecycle";

// Peal sends each event to a webhook endpoint the trigger creates when the
// workflow is activated, and deletes when it's deactivated
// (`lifecycle.ts`). Each delivery is checked against the endpoint's secret.

const deliveryOf = (
  functions: IWebhookFunctions,
  body: Buffer
): SignedDelivery => {
  const headers = functions.getHeaderData();

  return {
    body,
    id: headerIn(headers, "webhook-id"),
    signature: headerIn(headers, "webhook-signature"),
    timestamp: headerIn(headers, "webhook-timestamp"),
  };
};

/** What the lifecycle needs, from n8n's hook functions. */
const hooksOf = (functions: IHookFunctions): EndpointHooks => ({
  apiError: (details) => new NodeApiError(functions.getNode(), details),
  data: functions.getWorkflowStaticData("node"),
  eventTypes: asStrings(functions.getNodeParameter("events", [])),
  request: async (call, read) => await pealRequest(functions, call, read),
  socialAccountIds: asStrings(
    functions.getNodeParameter("socialAccountIds", [])
  ),
  url: functions.getNodeWebhookUrl("default") ?? "",
  workflowName: functions.getWorkflow().name ?? "workflow",
});

const checkExists = async function checkExists(
  this: IHookFunctions
): Promise<boolean> {
  return await endpointExists(hooksOf(this));
};

const create = async function create(this: IHookFunctions): Promise<boolean> {
  return await createEndpoint(hooksOf(this));
};

const deleteIt = async function deleteIt(
  this: IHookFunctions
): Promise<boolean> {
  await deleteEndpoint(hooksOf(this));

  return true;
};

export class PealTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Peal Trigger",
    credentials: [{ name: credentialName, required: true }],
    defaults: { name: "Peal Trigger" },
    description:
      "Starts the workflow when something happens in a Peal workspace",
    group: ["trigger"],
    icon: {
      dark: "file:../../icons/peal.dark.svg",
      light: "file:../../icons/peal.svg",
    },
    inputs: [],
    name: "pealTrigger",
    outputs: [NodeConnectionTypes.Main],
    properties: [
      {
        displayName:
          "Peal sends events only to public HTTPS addresses on port 443, so n8n must be reachable from the internet: a self-hosted n8n needs WEBHOOK_URL set to its public HTTPS address. A workspace has 10 webhook endpoints at most.",
        default: "",
        name: "notice",
        type: "notice",
      },
      {
        displayName: "Event Names or IDs",
        default: [],
        description:
          'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
        hint: "What happens in the workspace that starts the workflow",
        name: "events",
        required: true,
        type: "multiOptions",
        typeOptions: { loadOptionsMethod: "getEventTypes" },
      },
      {
        displayName: "Social Account Names or IDs",
        default: [],
        description:
          'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
        hint: "Only events about these social accounts. Empty hears every one.",
        name: "socialAccountIds",
        type: "multiOptions",
        typeOptions: { loadOptionsMethod: "getSocialAccounts" },
      },
    ],
    subtitle: '={{ $parameter["events"].join(", ") }}',
    version: 1,
    webhooks: [
      {
        httpMethod: "POST",
        name: "default",
        path: "webhook",
        responseMode: "onReceived",
      },
    ],
  };

  methods = { loadOptions: { getEventTypes, getSocialAccounts } };

  webhookMethods = {
    default: { checkExists, create, delete: deleteIt },
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const stored = readStoredEndpoint(this.getWorkflowStaticData("node"));
    const request = this.getRequestObject();

    if (request.rawBody === undefined) {
      await request.readRawBody();
    }

    const nowSeconds = Math.floor(Date.now() / 1000);

    const check =
      stored === undefined
        ? undefined
        : verify(stored.secret, deliveryOf(this, request.rawBody), nowSeconds);

    if (check?.valid !== true) {
      this.getResponseObject()
        .status(401)
        .json({ message: "The delivery's signature is not Peal's" });

      return { noWebhookResponse: true };
    }

    return { workflowData: [this.helpers.returnJsonArray(this.getBodyData())] };
  }
}

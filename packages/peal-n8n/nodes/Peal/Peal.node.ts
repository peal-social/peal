import type { INodeType, INodeTypeDescription } from "n8n-workflow";
import { NodeConnectionTypes } from "n8n-workflow";

import { credentialName, getQueues, getSocialAccounts } from "../shared/api";
import { analyticsFields, analyticsOperations } from "./resources/analytics";
import { mediaFields, mediaOperations } from "./resources/media";
import { postFields, postOperations } from "./resources/post";
import {
  socialAccountFields,
  socialAccountOperations,
} from "./resources/social-account";

export class Peal implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Peal",
    credentials: [{ name: credentialName, required: true }],
    defaults: { name: "Peal" },
    description:
      "Publish, schedule and queue social media posts, and upload their media, with Peal",
    group: ["output"],
    icon: {
      dark: "file:../../icons/peal.dark.svg",
      light: "file:../../icons/peal.svg",
    },
    inputs: [NodeConnectionTypes.Main],
    name: "peal",
    outputs: [NodeConnectionTypes.Main],
    properties: [
      {
        displayName: "Resource",
        default: "post",
        name: "resource",
        noDataExpression: true,
        options: [
          { name: "Analytics", value: "analytics" },
          { name: "Media", value: "media" },
          { name: "Post", value: "post" },
          { name: "Social Account", value: "socialAccount" },
        ],
        type: "options",
      },
      analyticsOperations,
      ...analyticsFields,
      mediaOperations,
      ...mediaFields,
      postOperations,
      ...postFields,
      socialAccountOperations,
      ...socialAccountFields,
    ],
    requestDefaults: {
      baseURL:
        '={{ ($credentials.server || "https://app.peal.social").replace(/\\/+$/, "") + "/api/v1" }}',
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
    },
    subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
    usableAsTool: true,
    version: 1,
  };

  methods = { loadOptions: { getQueues, getSocialAccounts } };
}

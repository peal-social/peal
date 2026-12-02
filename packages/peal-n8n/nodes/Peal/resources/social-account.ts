import type { INodeProperties } from "n8n-workflow";

import { paginateByCursor } from "../hooks";

const showFor = (operation: string[]) => ({
  show: { operation, resource: ["socialAccount"] },
});

const socialAccountIdPath =
  "{{ encodeURIComponent($parameter.socialAccountId) }}";

export const socialAccountOperations: INodeProperties = {
  displayName: "Operation",
  default: "getAll",
  displayOptions: { show: { resource: ["socialAccount"] } },
  name: "operation",
  noDataExpression: true,
  options: [
    {
      action: "Get a social account",
      description: "Get a social account connected to the workspace",
      name: "Get",
      routing: {
        request: {
          method: "GET",
          url: `=/social-accounts/${socialAccountIdPath}`,
        },
      },
      value: "get",
    },
    {
      action: "Get many social accounts",
      description:
        "List the social accounts connected to the workspace, with their status",
      name: "Get Many",
      routing: {
        operations: { pagination: paginateByCursor },
        request: { method: "GET", url: "/social-accounts" },
      },
      value: "getAll",
    },
  ],
  type: "options",
};

export const socialAccountFields: INodeProperties[] = [
  {
    displayName: "Social Account Name or ID",
    default: "",
    description:
      'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
    displayOptions: showFor(["get"]),
    name: "socialAccountId",
    required: true,
    type: "options",
    typeOptions: { loadOptionsMethod: "getSocialAccounts" },
  },
  {
    displayName: "Return All",
    default: false,
    description: "Whether to return all results or only up to a given limit",
    displayOptions: showFor(["getAll"]),
    name: "returnAll",
    routing: { send: { paginate: "={{ $value }}" } },
    type: "boolean",
  },
  {
    displayName: "Limit",
    default: 50,
    description: "Max number of results to return",
    displayOptions: {
      show: {
        operation: ["getAll"],
        resource: ["socialAccount"],
        returnAll: [false],
      },
    },
    name: "limit",
    routing: {
      output: {
        postReceive: [
          { properties: { property: "items" }, type: "rootProperty" },
        ],
      },
      send: {
        property: "limit",
        type: "query",
        value: "={{ String($value) }}",
      },
    },
    type: "number",
    typeOptions: { maxValue: 100, minValue: 1 },
  },
];

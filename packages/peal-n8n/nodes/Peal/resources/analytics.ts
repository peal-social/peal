import type { INodeProperties } from "n8n-workflow";

import { exportItems, exportQuery } from "../hooks";

const showFor = (operation: string[]) => ({
  show: { operation, resource: ["analytics"] },
});

export const analyticsOperations: INodeProperties = {
  displayName: "Operation",
  default: "export",
  displayOptions: { show: { resource: ["analytics"] } },
  name: "operation",
  noDataExpression: true,
  options: [
    {
      action: "Export the analytics",
      description:
        "Get the workspace's analytics between two days, one item per post or per day",
      name: "Export",
      routing: {
        output: { postReceive: [exportItems] },
        request: { method: "GET", url: "/analytics/export" },
        send: { preSend: [exportQuery] },
      },
      value: "export",
    },
  ],
  type: "options",
};

export const analyticsFields: INodeProperties[] = [
  {
    displayName: "Rows",
    default: "posts",
    description: "What each item counts",
    displayOptions: showFor(["export"]),
    name: "kind",
    options: [
      {
        description: "One item per social account and day, with its counts",
        name: "Days",
        value: "days",
      },
      {
        description:
          "One item per post published over the range, with its counts",
        name: "Posts",
        value: "posts",
      },
    ],
    type: "options",
  },
  {
    displayName: "From",
    default: "",
    description: "The first day, in UTC, included",
    displayOptions: showFor(["export"]),
    name: "from",
    required: true,
    type: "dateTime",
  },
  {
    displayName: "To",
    default: "",
    description: "The last day, in UTC, included: 366 days after From at most",
    displayOptions: showFor(["export"]),
    name: "to",
    required: true,
    type: "dateTime",
  },
];

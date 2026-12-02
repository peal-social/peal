import type { INodeProperties } from "n8n-workflow";

import { createPost, paginateByCursor, schedulePost, tagPost } from "../hooks";

const showFor = (operation: string[]) => ({
  show: { operation, resource: ["post"] },
});

const postIdPath = "{{ encodeURIComponent($parameter.postId) }}";

export const postOperations: INodeProperties = {
  displayName: "Operation",
  default: "create",
  displayOptions: { show: { resource: ["post"] } },
  name: "operation",
  noDataExpression: true,
  options: [
    {
      action: "Cancel a post",
      description:
        "Cancel a draft, a scheduled post, or what of a publishing post has not gone out",
      name: "Cancel",
      routing: {
        request: { method: "POST", url: `=/posts/${postIdPath}/cancel` },
      },
      value: "cancel",
    },
    {
      action: "Create a post",
      description:
        "Publish a post now, schedule it, queue it or save it as a draft",
      name: "Create",
      routing: {
        request: { method: "POST", url: "/posts" },
        send: { preSend: [createPost] },
      },
      value: "create",
    },
    {
      action: "Delete a post",
      description:
        "Delete a post from Peal. What went live stays on the platforms.",
      name: "Delete",
      routing: {
        output: {
          postReceive: [
            {
              properties: { value: '={{ { "deleted": true } }}' },
              type: "set",
            },
          ],
        },
        request: { method: "DELETE", url: `=/posts/${postIdPath}` },
      },
      value: "delete",
    },
    {
      action: "Get a post",
      description:
        "Get a post, where it stands on each social account and what went live",
      name: "Get",
      routing: { request: { method: "GET", url: `=/posts/${postIdPath}` } },
      value: "get",
    },
    {
      action: "Get many posts",
      description: "List the workspace's posts, newest first",
      name: "Get Many",
      routing: {
        operations: { pagination: paginateByCursor },
        request: { method: "GET", url: "/posts" },
      },
      value: "getAll",
    },
    {
      action: "Schedule a post",
      description:
        "Give a draft its time, or move a scheduled post to another time or queue",
      name: "Schedule",
      routing: {
        request: { method: "POST", url: `=/posts/${postIdPath}/schedule` },
        send: { preSend: [schedulePost] },
      },
      value: "schedule",
    },
    {
      action: "Send a post now",
      description: "Send a draft or a scheduled post at once",
      name: "Send Now",
      routing: {
        request: { method: "POST", url: `=/posts/${postIdPath}/send` },
      },
      value: "send",
    },
    {
      action: "Set the tags of a post",
      description: "Give a post its tags, in place of those it had",
      name: "Set Tags",
      routing: {
        request: { method: "PUT", url: `=/posts/${postIdPath}/tags` },
        send: { preSend: [tagPost] },
      },
      value: "setTags",
    },
    {
      action: "Unschedule a post",
      description: "Take a scheduled post back to draft",
      name: "Unschedule",
      routing: {
        request: { method: "POST", url: `=/posts/${postIdPath}/unschedule` },
      },
      value: "unschedule",
    },
  ],
  type: "options",
};

const timeZoneField = (operation: string, when: string[]): INodeProperties => ({
  displayName: "Time Zone",
  default: "",
  description:
    "The IANA time zone the post is scheduled in, such as Europe/Paris. Empty uses the workflow's time zone.",
  displayOptions: {
    show: { operation: [operation], resource: ["post"], when },
  },
  name: "timeZone",
  placeholder: "Europe/Paris",
  type: "string",
});

const scheduledAtField = (operation: string): INodeProperties => ({
  displayName: "Date and Time",
  default: "",
  description:
    "When the post goes out. A time without an offset is read on the time zone's clock.",
  displayOptions: {
    show: { operation: [operation], resource: ["post"], when: ["at"] },
  },
  name: "scheduledAt",
  required: true,
  type: "dateTime",
});

const queueField = (operation: string): INodeProperties => ({
  displayName: "Queue Name or ID",
  default: "",
  description:
    'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
  displayOptions: {
    show: { operation: [operation], resource: ["post"], when: ["queue"] },
  },
  name: "queueId",
  required: true,
  type: "options",
  typeOptions: { loadOptionsMethod: "getQueues" },
});

const createFields: INodeProperties[] = [
  {
    displayName: "Social Account Names or IDs",
    default: [],
    description:
      'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
    displayOptions: showFor(["create"]),
    name: "socialAccountIds",
    required: true,
    type: "multiOptions",
    typeOptions: { loadOptionsMethod: "getSocialAccounts" },
  },
  {
    displayName: "Text",
    default: "",
    description:
      "What the post says. Peal counts it against each platform's limit.",
    displayOptions: showFor(["create"]),
    name: "text",
    required: true,
    type: "string",
    typeOptions: { rows: 4 },
  },
  {
    displayName: "Publish",
    default: "now",
    description: "When the post goes out",
    displayOptions: showFor(["create"]),
    name: "when",
    options: [
      {
        description: "Schedule it for a date and time",
        name: "At a Time",
        value: "at",
      },
      {
        description: "Put it on the next free time of a queue",
        name: "In the Next Queue Slot",
        value: "queue",
      },
      { description: "Publish it at once", name: "Now", value: "now" },
      {
        description: "Keep it as a draft, to schedule later",
        name: "Save as Draft",
        value: "draft",
      },
    ],
    type: "options",
  },
  scheduledAtField("create"),
  timeZoneField("create", ["at", "now"]),
  queueField("create"),
  {
    displayName: "Additional Fields",
    default: {},
    displayOptions: showFor(["create"]),
    name: "additionalFields",
    options: [
      {
        displayName: "Allow Duplicate",
        default: false,
        description:
          "Whether to send the post even when the same text went to one of its social accounts recently",
        name: "allowDuplicate",
        type: "boolean",
      },
      {
        displayName: "Follow-Ups",
        default: {},
        description:
          "Parts that follow the post, such as the next posts of a thread",
        name: "followUps",
        options: [
          {
            displayName: "Follow-Up",
            name: "followUp",
            values: [
              {
                displayName: "Text",
                default: "",
                description: "What the follow-up says",
                name: "text",
                type: "string",
                typeOptions: { rows: 2 },
              },
              {
                displayName: "Delay (Seconds)",
                default: 0,
                description: "How long after the part before it",
                name: "delaySeconds",
                type: "number",
                typeOptions: { maxValue: 86_400, minValue: 0 },
              },
            ],
          },
        ],
        placeholder: "Add Follow-Up",
        type: "fixedCollection",
        typeOptions: { multipleValues: true },
      },
      {
        displayName: "Idempotency Key",
        default: "",
        description:
          "A key that makes sending this request again safe: Peal answers the first post instead of creating another. Use one per item, such as the execution's ID and the item's index.",
        name: "idempotencyKey",
        type: "string",
      },
      {
        displayName: "Media",
        default: {},
        description:
          "Images, videos or documents uploaded to Peal, in the order they show",
        name: "media",
        options: [
          {
            displayName: "Media",
            name: "item",
            values: [
              {
                displayName: "Media ID",
                default: "",
                description:
                  "The ID Peal gave the media when it was uploaded or imported",
                name: "mediaId",
                type: "string",
              },
              {
                displayName: "Alt Text",
                default: "",
                description:
                  "A description of the image for people who can't see it, in this post",
                name: "altText",
                type: "string",
              },
            ],
          },
        ],
        placeholder: "Add Media",
        type: "fixedCollection",
        typeOptions: { multipleValues: true },
      },
      {
        displayName: "Text per Social Account",
        default: {},
        description:
          "Another text for some social accounts, in place of the post's",
        name: "textPerSocialAccount",
        options: [
          {
            displayName: "Text",
            name: "override",
            values: [
              {
                displayName: "Social Account Name or ID",
                default: "",
                description:
                  'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
                name: "socialAccountId",
                type: "options",
                typeOptions: { loadOptionsMethod: "getSocialAccounts" },
              },
              {
                displayName: "Text",
                default: "",
                description: "What the post says on that social account",
                name: "text",
                type: "string",
                typeOptions: { rows: 2 },
              },
            ],
          },
        ],
        placeholder: "Add Text",
        type: "fixedCollection",
        typeOptions: { multipleValues: true },
      },
    ],
    placeholder: "Add Field",
    type: "collection",
  },
];

const postIdField: INodeProperties = {
  displayName: "Post ID",
  default: "",
  description: "The ID of the post",
  displayOptions: showFor([
    "cancel",
    "delete",
    "get",
    "schedule",
    "send",
    "setTags",
    "unschedule",
  ]),
  name: "postId",
  required: true,
  type: "string",
};

const scheduleFields: INodeProperties[] = [
  {
    displayName: "Publish",
    default: "at",
    description: "When the post goes out",
    displayOptions: showFor(["schedule"]),
    name: "when",
    options: [
      {
        description: "Schedule it for a date and time",
        name: "At a Time",
        value: "at",
      },
      {
        description: "Put it on the next free time of a queue",
        name: "In the Next Queue Slot",
        value: "queue",
      },
    ],
    type: "options",
  },
  scheduledAtField("schedule"),
  timeZoneField("schedule", ["at"]),
  queueField("schedule"),
];

const tagFields: INodeProperties[] = [
  {
    displayName: "Tag IDs",
    default: "",
    description:
      "The post's tags, by ID, separated by commas: 10 at most. Empty takes them all off.",
    displayOptions: showFor(["setTags"]),
    name: "tagIds",
    type: "string",
  },
];

const listFields: INodeProperties[] = [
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
      show: { operation: ["getAll"], resource: ["post"], returnAll: [false] },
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
  {
    displayName: "Filters",
    default: {},
    displayOptions: showFor(["getAll"]),
    name: "filters",
    options: [
      {
        displayName: "Status",
        default: "scheduled",
        name: "status",
        options: [
          { name: "Cancelled", value: "cancelled" },
          { name: "Draft", value: "draft" },
          { name: "Finished", value: "finished" },
          { name: "Pending Approval", value: "pendingApproval" },
          { name: "Publishing", value: "publishing" },
          { name: "Scheduled", value: "scheduled" },
        ],
        routing: { send: { property: "status", type: "query" } },
        type: "options",
      },
    ],
    placeholder: "Add Filter",
    type: "collection",
  },
];

export const postFields: INodeProperties[] = [
  ...createFields,
  postIdField,
  ...scheduleFields,
  ...tagFields,
  ...listFields,
];

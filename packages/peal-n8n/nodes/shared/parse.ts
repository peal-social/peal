import type { IDataObject, JsonObject } from "n8n-workflow";

// The node's one boundary with untyped data: n8n's parameters, which it hands
// over as loose values, and Peal's JSON answers. n8n Cloud refuses nodes with
// runtime dependencies, so there is no schema library: each reader here checks
// the shape it needs and returns a typed value, or nothing.

/** Reads an API answer into a typed value, as every reader here does. */
export type Reader<Answer> = (answer: unknown) => Answer;

/** Whether `value` is a JSON object. */
export const isJsonObject = (value: unknown): value is IDataObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fieldOf = (value: unknown, key: string): unknown =>
  isJsonObject(value) ? value[key] : undefined;

/** A parameter read as text: empty when it isn't a string. */
export const asText = (value: unknown): string =>
  typeof value === "string" ? value : "";

// What a Luxon DateTime offers, which is what n8n's date expressions give.
const isDateTime = (
  value: unknown
): value is { readonly toISO: () => unknown } =>
  typeof value === "object" &&
  value !== null &&
  "toISO" in value &&
  typeof value.toISO === "function";

/**
 * A date parameter read as text: a string as it is, a Date or a Luxon DateTime
 * (what n8n's `$now` and its date expressions give) as ISO 8601.
 */
export const asDateText = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  }

  if (isDateTime(value)) {
    const iso = value.toISO();

    return typeof iso === "string" ? iso : "";
  }

  return "";
};

/** A parameter read as a list of strings, such as a multi-option field. */
export const asStrings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];

/** A parameter read as an object, such as a collection: empty when it isn't one. */
export const asObject = (value: unknown): IDataObject =>
  isJsonObject(value) ? value : {};

/** A string field of an object. */
export const textIn = (value: unknown, key: string): string | undefined => {
  const field = fieldOf(value, key);

  return typeof field === "string" ? field : undefined;
};

/** A finite number field of an object. */
export const numberIn = (value: unknown, key: string): number | undefined => {
  const field = fieldOf(value, key);

  return typeof field === "number" && Number.isFinite(field)
    ? field
    : undefined;
};

/** A boolean field of an object. */
export const booleanIn = (value: unknown, key: string): boolean | undefined => {
  const field = fieldOf(value, key);

  return typeof field === "boolean" ? field : undefined;
};

/** The rows of a fixed collection, which n8n keeps under one key. */
export const rowsIn = (value: unknown, key: string): IDataObject[] => {
  const rows = fieldOf(value, key);

  return Array.isArray(rows) ? rows.filter(isJsonObject) : [];
};

/** One page of a Peal list: its items and the cursor of the next page. */
export interface Page {
  readonly items: readonly IDataObject[];
  readonly nextCursor: string | undefined;
}

export const readPage = (value: unknown): Page => {
  const items = fieldOf(value, "items");

  return {
    items: Array.isArray(items) ? items.filter(isJsonObject) : [],
    nextCursor: textIn(value, "nextCursor"),
  };
};

export type SocialAccountStatus =
  | "active"
  | "disabled"
  | "pending"
  | "reconnectNeeded";

/** A connected social account, as the pickers show it. */
export interface SocialAccount {
  readonly handle: string;
  readonly id: string;
  readonly name: string;
  readonly platform: string;
  readonly status: SocialAccountStatus;
}

const statuses: ReadonlySet<string> = new Set([
  "active",
  "disabled",
  "pending",
  "reconnectNeeded",
]);

const isStatus = (value: string | undefined): value is SocialAccountStatus =>
  value !== undefined && statuses.has(value);

const readSocialAccount = (item: IDataObject): SocialAccount[] => {
  const id = textIn(item, "id");

  if (id === undefined) {
    return [];
  }

  const handle = textIn(item, "handle") ?? id;
  const status = textIn(item, "status");

  return [
    {
      handle,
      id,
      name: textIn(item, "label") ?? textIn(item, "displayName") ?? handle,
      platform: textIn(item, "platform") ?? "",
      status: isStatus(status) ? status : "active",
    },
  ];
};

/** One page of `GET /social-accounts`. */
export interface SocialAccountPage {
  readonly items: readonly SocialAccount[];
  readonly nextCursor: string | undefined;
}

export const readSocialAccountPage = (value: unknown): SocialAccountPage => {
  const page = readPage(value);

  return {
    items: page.items.flatMap(readSocialAccount),
    nextCursor: page.nextCursor,
  };
};

/** A choice of a picker: what it shows and the id it sends. */
export interface Choice {
  readonly description?: string;
  readonly name: string;
  readonly value: string;
}

/** The workspace's queues, by name, from `GET /queues`. */
export const readQueues = (value: unknown): Choice[] =>
  readPage(value)
    .items.flatMap((item) => {
      const id = textIn(item, "id");

      return id === undefined
        ? []
        : [{ name: textIn(item, "name") ?? id, value: id }];
    })
    .toSorted((left, right) => left.name.localeCompare(right.name));

/** The event types an endpoint may hear, by type, from `GET /webhooks/event-types`. */
export const readEventTypes = (value: unknown): Choice[] =>
  readPage(value)
    .items.flatMap((item) => {
      const type = textIn(item, "type");
      const description = textIn(item, "description");

      return type === undefined
        ? []
        : [
            description === undefined
              ? { name: type, value: type }
              : { description, name: type, value: type },
          ];
    })
    .toSorted((left, right) => left.name.localeCompare(right.name));

/** Peal's export in one JSON object a line, read as objects. */
export const readLines = (text: string): IDataObject[] =>
  text.split("\n").flatMap((line, index) => {
    if (line.trim().length === 0) {
      return [];
    }

    const row: unknown = JSON.parse(line);

    if (!isJsonObject(row)) {
      throw new Error(
        `Peal's export holds something else than an object on line ${index + 1}`
      );
    }

    return [row];
  });

/**
 * The rows of Peal's export, whatever n8n made of its body: the text of its
 * lines, or one object when n8n's request helper parsed a one-line export as
 * JSON on its own.
 */
export const readExport = (body: unknown): IDataObject[] => {
  if (typeof body === "string") {
    return readLines(body);
  }

  if (Buffer.isBuffer(body)) {
    return readLines(body.toString("utf-8"));
  }

  if (isJsonObject(body)) {
    return [body];
  }

  if (body === undefined || body === null) {
    return [];
  }

  throw new Error("Peal's export is not one JSON object a line");
};

/** A request Peal signed for the store, to send as it is. */
export interface SignedRequest {
  readonly headers: Readonly<Record<string, string>>;
  readonly method: "PUT";
  readonly url: string;
}

const readSignedRequest = (value: unknown): SignedRequest | undefined => {
  const url = textIn(value, "url");

  if (url === undefined || textIn(value, "method") !== "PUT") {
    return undefined;
  }

  const headers = Object.fromEntries(
    Object.entries(asObject(fieldOf(value, "headers"))).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string"
    )
  );

  return { headers, method: "PUT", url };
};

export interface UploadPart {
  readonly byteSize: number;
  readonly request: SignedRequest;
}

/** Where to send a new file: its requests, in part order. */
export interface PreparedUpload {
  readonly mediaId: string;
  readonly parts: readonly UploadPart[];
}

interface NumberedPart extends UploadPart {
  readonly order: number;
}

const readPart = (value: unknown): NumberedPart | undefined => {
  const byteSize = numberIn(value, "byteSize");
  const request = readSignedRequest(fieldOf(value, "request"));

  // A file sent in one request has no part number.
  return byteSize === undefined || request === undefined
    ? undefined
    : { byteSize, order: numberIn(value, "partNumber") ?? 0, request };
};

/** Reads `POST /media`'s answer: the file's id and the requests that send it. */
export const readPreparedUpload = (
  value: unknown
): PreparedUpload | undefined => {
  const mediaId = textIn(fieldOf(value, "media"), "id");
  const rows = fieldOf(fieldOf(value, "upload"), "requests");
  const parts = Array.isArray(rows) ? rows.map(readPart) : [];
  const read = parts.filter((part) => part !== undefined);

  return mediaId === undefined ||
    read.length === 0 ||
    read.length !== parts.length
    ? undefined
    : {
        mediaId,
        parts: read
          .toSorted((left, right) => left.order - right.order)
          .map(({ byteSize, request }) => ({ byteSize, request })),
      };
};

/** A webhook endpoint as the trigger keeps it: its id and its signing secret. */
export interface StoredEndpoint {
  readonly id: string;
  readonly secret: string;
}

// An endpoint without its id or its secret is no use: the trigger could not
// delete it or check a delivery's signature.
const storedEndpointOf = (
  id: string | undefined,
  secret: string | undefined
): StoredEndpoint | undefined =>
  id === undefined || secret === undefined || id === "" || secret === ""
    ? undefined
    : { id, secret };

/** Reads `POST /webhooks`'s answer: the endpoint, and its secret, shown this once. */
export const readCreatedEndpoint = (
  value: unknown
): StoredEndpoint | undefined =>
  storedEndpointOf(
    textIn(fieldOf(value, "webhook"), "id"),
    textIn(value, "secret")
  );

/** Reads the endpoint the trigger kept in its static data, with its secret. */
export const readStoredEndpoint = (
  value: unknown
): StoredEndpoint | undefined =>
  storedEndpointOf(textIn(value, "endpointId"), textIn(value, "secret"));

/**
 * What the trigger compares with its settings: the address, the events, the
 * social accounts, and whether Peal still delivers to it.
 */
export interface Endpoint {
  readonly eventTypes: readonly string[];
  readonly socialAccountIds: readonly string[];
  readonly status: string;
  readonly url: string;
}

/** Reads `GET /webhooks/{webhookId}`'s answer. */
export const readEndpoint = (value: unknown): Endpoint | undefined => {
  const url = textIn(value, "url");

  return url === undefined
    ? undefined
    : {
        eventTypes: asStrings(fieldOf(value, "eventTypes")),
        socialAccountIds: asStrings(fieldOf(value, "socialAccountIds")),
        status: textIn(value, "status") ?? "",
        url,
      };
};

/** An endpoint of the workspace's list: its id and the address it sends to. */
export interface ListedEndpoint {
  readonly id: string;
  readonly url: string;
}

/** One page of `GET /webhooks`. */
export interface EndpointPage {
  readonly items: readonly ListedEndpoint[];
  readonly nextCursor: string | undefined;
}

export const readEndpointPage = (value: unknown): EndpointPage => {
  const page = readPage(value);

  return {
    items: page.items.flatMap((item) => {
      const id = textIn(item, "id");
      const url = textIn(item, "url");

      return id === undefined || url === undefined ? [] : [{ id, url }];
    }),
    nextCursor: page.nextCursor,
  };
};

/** The HTTP status of a failed request, as n8n's request helpers report it. */
export const readHttpStatus = (error: unknown): number | undefined => {
  const status = Number(
    fieldOf(error, "httpCode") ??
      fieldOf(error, "statusCode") ??
      fieldOf(fieldOf(error, "response"), "status")
  );

  return Number.isInteger(status) ? status : undefined;
};

/** A request header's value, or empty. */
export const headerIn = (headers: unknown, name: string): string =>
  textIn(headers, name) ?? "";

/** For answers the caller has no use for, such as a deletion's. */
export const ignoreAnswer = (): undefined => undefined;

const isErrorObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What n8n's NodeApiError reads from a failed request: the error itself, or its text. */
export const errorDetailsOf = (error: unknown): JsonObject =>
  isErrorObject(error) ? error : { message: String(error) };

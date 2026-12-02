import type {
  DeclarativeRestApiSettings,
  IDataObject,
  IExecutePaginationFunctions,
  IExecuteSingleFunctions,
  IHttpRequestOptions,
  IN8nHttpFullResponse,
  INodeExecutionData,
} from "n8n-workflow";
import { NodeOperationError } from "n8n-workflow";

import { pealRequest } from "../shared/api";
import type { Page, UploadPart } from "../shared/parse";
import {
  asDateText,
  asObject,
  asStrings,
  asText,
  readExport,
  readPage,
  readPreparedUpload,
  textIn,
} from "../shared/parse";
import type { TimingFields, When } from "../shared/post-body";
import {
  additionalFieldsOf,
  listOf,
  postBody,
  scheduleOf,
  timeZoneOf,
} from "../shared/post-body";
import { calls, pathOf } from "../shared/routes";
import { dayOf } from "../shared/time";

// The request hooks of the Peal node: what the declarative routing can't say
// alone, such as a post's body, an upload's several requests and cursor pages.
// n8n calls each one with its execution context as `this`.

const whens: ReadonlySet<string> = new Set(["at", "draft", "now", "queue"]);

const isWhen = (value: string): value is When => whens.has(value);

const fail = (
  functions: IExecuteSingleFunctions,
  message: string
): NodeOperationError =>
  new NodeOperationError(functions.getNode(), message, {
    itemIndex: functions.getItemIndex(),
  });

const parameterText = (
  functions: IExecuteSingleFunctions,
  name: string
): string => asText(functions.getNodeParameter(name, ""));

const additionalOf = (functions: IExecuteSingleFunctions): IDataObject =>
  asObject(functions.getNodeParameter("additionalFields", {}));

/** Reads the fields that say when a post goes out. */
const timingFieldsOf = (
  functions: IExecuteSingleFunctions,
  fallback: When
): TimingFields => {
  const when = parameterText(functions, "when");

  return {
    queueId: parameterText(functions, "queueId"),
    scheduledAt: asDateText(functions.getNodeParameter("scheduledAt", "")),
    timeZone: timeZoneOf(
      parameterText(functions, "timeZone"),
      functions.getTimezone()
    ),
    when: isWhen(when) ? when : fallback,
  };
};

/** The headers of a request, with the Idempotency Key field's value when set. */
const withIdempotencyKey = (
  functions: IExecuteSingleFunctions,
  requestOptions: IHttpRequestOptions
): IDataObject => {
  const key = (textIn(additionalOf(functions), "idempotencyKey") ?? "").trim();
  const headers: IDataObject = { ...requestOptions.headers };

  if (key.length > 0) {
    headers["Idempotency-Key"] = key;
  }

  return headers;
};

/** Builds the body of a new post or draft, and its idempotency key. */
export const createPost = async function createPost(
  this: IExecuteSingleFunctions,
  requestOptions: IHttpRequestOptions
): Promise<IHttpRequestOptions> {
  const result = postBody({
    ...timingFieldsOf(this, "now"),
    additional: additionalFieldsOf(additionalOf(this)),
    socialAccountIds: asStrings(this.getNodeParameter("socialAccountIds", [])),
    text: parameterText(this, "text"),
  });

  if (!result.ok) {
    throw fail(this, result.message);
  }

  return {
    ...requestOptions,
    body: result.body,
    headers: withIdempotencyKey(this, requestOptions),
  };
};

/** Builds the body of a schedule: a time, or a queue's next free time. */
export const schedulePost = async function schedulePost(
  this: IExecuteSingleFunctions,
  requestOptions: IHttpRequestOptions
): Promise<IHttpRequestOptions> {
  const result = scheduleOf(timingFieldsOf(this, "at"));

  if (!result.ok) {
    throw fail(this, result.message);
  }

  return { ...requestOptions, body: { schedule: result.body } };
};

/** Builds the body of a post's tags from the comma-separated field. */
export const tagPost = async function tagPost(
  this: IExecuteSingleFunctions,
  requestOptions: IHttpRequestOptions
): Promise<IHttpRequestOptions> {
  return {
    ...requestOptions,
    body: { tagIds: listOf(parameterText(this, "tagIds")) },
  };
};

/**
 * The export's request: a file of lines, not one JSON document. n8n's
 * request helper still parses a one-line answer as JSON, which `readExport`
 * reads as one row. Asking for text instead would cost Peal's JSON message
 * in the error n8n shows when Peal refuses the export.
 */
export const exportOptions = (
  requestOptions: IHttpRequestOptions,
  qs: IDataObject
): IHttpRequestOptions => ({
  ...requestOptions,
  json: false,
  qs,
});

/** Turns the export's dates into days, and asks for one JSON object a line. */
export const exportQuery = async function exportQuery(
  this: IExecuteSingleFunctions,
  requestOptions: IHttpRequestOptions
): Promise<IHttpRequestOptions> {
  const qs: IDataObject = {
    ...requestOptions.qs,
    format: "ndjson",
    kind: parameterText(this, "kind"),
  };

  for (const bound of ["from", "to"]) {
    const value = asDateText(this.getNodeParameter(bound, ""));
    const day = dayOf(value);

    if (day === undefined) {
      throw fail(this, `"${value}" is not a date, such as 2026-12-01`);
    }

    qs[bound] = day;
  }

  return exportOptions(requestOptions, qs);
};

/** Splits the export's lines into one item each. */
export const exportItems = async function exportItems(
  this: IExecuteSingleFunctions,
  _items: INodeExecutionData[],
  response: IN8nHttpFullResponse
): Promise<INodeExecutionData[]> {
  try {
    return readExport(response.body).map((json) => ({ json }));
  } catch (error) {
    throw fail(this, error instanceof Error ? error.message : String(error));
  }
};

/** Where each part of a file starts and ends, or nothing when the sizes don't add up. */
export const slicesOf = (
  sizes: readonly number[],
  fileLength: number
): { readonly end: number; readonly start: number }[] | undefined => {
  const slices: { end: number; start: number }[] = [];
  let start = 0;

  for (const size of sizes) {
    slices.push({ end: start + size, start });
    start += size;
  }

  return start === fileLength ? slices : undefined;
};

/** Sends the parts of a file one after the other, with the requests Peal signed. */
const sendParts = async (
  functions: IExecuteSingleFunctions,
  parts: readonly UploadPart[],
  file: Buffer
): Promise<boolean> => {
  const slices = slicesOf(
    parts.map((part) => part.byteSize),
    file.length
  );

  if (slices === undefined) {
    return false;
  }

  // One part at a time, so a large video never sits in memory twice.
  const sendFrom = async (index: number): Promise<void> => {
    const part = parts[index];
    const slice = slices[index];

    if (part === undefined || slice === undefined) {
      return;
    }

    await functions.helpers.httpRequest({
      body: file.subarray(slice.start, slice.end),
      headers: { ...part.request.headers },
      json: false,
      method: part.request.method,
      url: part.request.url,
    });
    await sendFrom(index + 1);
  };

  await sendFrom(0);

  return true;
};

/**
 * Uploads the item's binary file: declares it, sends the bytes to the
 * addresses Peal signs, then lets the routing complete it.
 */
export const uploadMedia = async function uploadMedia(
  this: IExecuteSingleFunctions,
  requestOptions: IHttpRequestOptions
): Promise<IHttpRequestOptions> {
  const property = parameterText(this, "binaryPropertyName");
  const binary = this.helpers.assertBinaryData(property);
  const file = await this.helpers.getBinaryDataBuffer(property);
  const altText = textIn(additionalOf(this), "altText") ?? "";

  const start: IDataObject = {
    byteSize: file.length,
    contentType: binary.mimeType,
  };

  if (binary.fileName !== undefined) {
    start.fileName = binary.fileName;
  }

  if (altText.length > 0) {
    start.altText = altText;
  }

  const upload = await pealRequest(
    this,
    { body: start, call: calls.createMedia },
    readPreparedUpload
  );

  if (upload === undefined) {
    throw fail(this, "Peal did not answer with an upload to send the file to");
  }

  if (!(await sendParts(this, upload.parts, file))) {
    throw fail(this, "Peal's upload did not match the file's size: try again");
  }

  // Completing takes no body: the alt text went with the file's declaration.
  return {
    ...requestOptions,
    body: undefined,
    method: calls.completeMedia.method,
    url: pathOf(calls.completeMedia, { mediaId: upload.mediaId }),
  };
};

const pageSize = "100";

/** Fetches one page of a list, for the query given. */
export type FetchPage = (qs: IDataObject) => Promise<Page>;

/**
 * Reads every page of a list: Peal answers `items` and a `nextCursor`, null on
 * the last page. The filters stay the same from page to page.
 */
export const readAllPages = async (
  fetchPage: FetchPage,
  filters: IDataObject
): Promise<INodeExecutionData[]> => {
  const readFrom = async (
    cursor: string | undefined
  ): Promise<INodeExecutionData[]> => {
    const qs: IDataObject = { ...filters, limit: pageSize };

    if (cursor !== undefined) {
      qs.cursor = cursor;
    }

    const page = await fetchPage(qs);
    const rows = page.items.map((json) => ({ json }));

    // Each page needs the cursor of the one before it.
    return page.nextCursor === undefined
      ? rows
      : [...rows, ...(await readFrom(page.nextCursor))];
  };

  return await readFrom(undefined);
};

/** The pagination of every Get Many operation: all of a list's pages. */
export const paginateByCursor = async function paginateByCursor(
  this: IExecutePaginationFunctions,
  requestData: DeclarativeRestApiSettings.ResultOptions
): Promise<INodeExecutionData[]> {
  const fetchPage: FetchPage = async (qs) => {
    const [response] = await this.makeRoutingRequest({
      ...requestData,
      options: { ...requestData.options, qs },
    });

    return readPage(response?.json);
  };

  return await readAllPages(fetchPage, requestData.options.qs ?? {});
};

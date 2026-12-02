import type { IDataObject, JsonObject } from "n8n-workflow";

import type { PealCall } from "../shared/api";
import type { ListedEndpoint, Reader } from "../shared/parse";
import {
  errorDetailsOf,
  ignoreAnswer,
  readCreatedEndpoint,
  readEndpoint,
  readEndpointPage,
  readHttpStatus,
  readStoredEndpoint,
} from "../shared/parse";
import { calls } from "../shared/routes";

// The trigger's webhook endpoint in Peal, through what the node's hooks give
// it. Peal shows an endpoint's secret once, when it creates it: the node
// keeps it in its static data, with the endpoint's id, to verify every
// delivery.
//
// Activating deletes every endpoint of the workspace sending to the node's
// address, not only the one the node kept: an endpoint whose creation
// answer was lost, or whose id n8n never saved, would otherwise hold one of
// the workspace's endpoints for good. n8n calls create only once it has
// given this workflow the address, so the address is this node's then.
// Deactivating deletes only the endpoint the node kept: n8n may call delete
// for a copied workflow whose address it refused, which shares the
// address of the workflow it was copied from.

/** What the lifecycle reads and changes, from n8n's hook functions. */
export interface EndpointHooks {
  /** A failed request, as n8n shows it: a NodeApiError, in the node. */
  readonly apiError: (details: JsonObject) => Error;
  /** The node's static data, which keeps the endpoint's id and secret. */
  readonly data: IDataObject;
  /** The event types and social accounts the node is set to. */
  readonly eventTypes: readonly string[];
  readonly socialAccountIds: readonly string[];
  /** The node's production webhook address. */
  readonly url: string;
  readonly workflowName: string;
  /** Sends one request to Peal's API with the node's credential. */
  readonly request: <Answer>(
    call: PealCall,
    read: Reader<Answer>
  ) => Promise<Answer>;
}

const notFound = 404;

const pageSize = "100";

const sameMembers = (
  left: readonly string[],
  right: readonly string[]
): boolean =>
  left.length === right.length && left.every((entry) => right.includes(entry));

/** An address as Peal and n8n may each write it: `new URL`'s form, or as it is. */
const normalised = (url: string): string => {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
};

/** Whether two addresses are the same once each is normalised. */
export const sameUrl = (left: string, right: string): boolean =>
  normalised(left) === normalised(right);

/** Whether Peal still has the endpoint the node kept, enabled, with its settings. */
export const endpointExists = async (
  hooks: EndpointHooks
): Promise<boolean> => {
  const stored = readStoredEndpoint(hooks.data);

  if (stored === undefined) {
    return false;
  }

  try {
    const endpoint = await hooks.request(
      { call: calls.getEndpoint, parameters: { webhookId: stored.id } },
      readEndpoint
    );

    return (
      endpoint !== undefined &&
      endpoint.status === "enabled" &&
      sameUrl(endpoint.url, hooks.url) &&
      sameMembers(endpoint.eventTypes, hooks.eventTypes) &&
      sameMembers(endpoint.socialAccountIds, hooks.socialAccountIds)
    );
  } catch (error) {
    if (readHttpStatus(error) === notFound) {
      return false;
    }

    throw hooks.apiError(errorDetailsOf(error));
  }
};

/** Sends a request, as a NodeApiError when Peal refuses it. */
const send = async <Answer>(
  hooks: EndpointHooks,
  call: PealCall,
  read: Reader<Answer>
): Promise<Answer> => {
  try {
    return await hooks.request(call, read);
  } catch (error) {
    throw hooks.apiError(errorDetailsOf(error));
  }
};

/** Every endpoint of the workspace, from all the pages of its list. */
const listEndpoints = async (
  hooks: EndpointHooks
): Promise<ListedEndpoint[]> => {
  const readFrom = async (
    cursor: string | undefined
  ): Promise<ListedEndpoint[]> => {
    const qs: IDataObject = { limit: pageSize };

    if (cursor !== undefined) {
      qs.cursor = cursor;
    }

    const page = await send(
      hooks,
      { call: calls.listEndpoints, qs },
      readEndpointPage
    );

    return page.nextCursor === undefined
      ? [...page.items]
      : [...page.items, ...(await readFrom(page.nextCursor))];
  };

  return await readFrom(undefined);
};

/** Deletes one endpoint; one Peal has no more is what deleting asked for. */
const deleteOne = async (hooks: EndpointHooks, id: string): Promise<void> => {
  try {
    await hooks.request(
      { call: calls.deleteEndpoint, parameters: { webhookId: id } },
      ignoreAnswer
    );
  } catch (error) {
    if (readHttpStatus(error) !== notFound) {
      throw hooks.apiError(errorDetailsOf(error));
    }
  }
};

/** Forgets the endpoint the node kept, and its secret. */
const forget = (hooks: EndpointHooks): void => {
  delete hooks.data.endpointId;
  delete hooks.data.secret;
};

/** Deletes the endpoint the node kept, if Peal still has it, and forgets it. */
export const deleteEndpoint = async (hooks: EndpointHooks): Promise<void> => {
  const stored = readStoredEndpoint(hooks.data);

  if (stored !== undefined) {
    await deleteOne(hooks, stored.id);
  }

  forget(hooks);
};

/**
 * Creates the endpoint, after deleting the one the node kept and every other
 * one sending to the node's address, and keeps its id and secret.
 */
export const createEndpoint = async (
  hooks: EndpointHooks
): Promise<boolean> => {
  const stored = readStoredEndpoint(hooks.data);
  const listed = await listEndpoints(hooks);

  const ids = new Set(
    listed
      .filter((endpoint) => sameUrl(endpoint.url, hooks.url))
      .map((endpoint) => endpoint.id)
  );

  if (stored !== undefined) {
    ids.add(stored.id);
  }

  await Promise.all(
    [...ids].map(async (id) => {
      await deleteOne(hooks, id);
    })
  );

  forget(hooks);

  const body: IDataObject = {
    description: `n8n: ${hooks.workflowName}`.slice(0, 200),
    eventTypes: [...hooks.eventTypes],
    url: hooks.url,
  };

  // Without social accounts the endpoint hears every one.
  if (hooks.socialAccountIds.length > 0) {
    body.socialAccountIds = [...hooks.socialAccountIds];
  }

  const created = await send(
    hooks,
    { body, call: calls.createEndpoint },
    readCreatedEndpoint
  );

  if (created === undefined) {
    throw hooks.apiError({
      message:
        "Peal did not answer with the webhook endpoint and its secret: deactivate the workflow and activate it again",
    });
  }

  hooks.data.endpointId = created.id;
  hooks.data.secret = created.secret;

  return true;
};

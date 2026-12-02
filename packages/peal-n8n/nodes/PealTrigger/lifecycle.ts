import type { IDataObject, JsonObject } from "n8n-workflow";

import type { PealCall } from "../shared/api";
import type { Reader } from "../shared/parse";
import {
  errorDetailsOf,
  ignoreAnswer,
  readCreatedEndpoint,
  readEndpoint,
  readHttpStatus,
  readStoredEndpoint,
} from "../shared/parse";
import { calls } from "../shared/routes";

// The trigger's webhook endpoint in Peal, through what the node's hooks give
// it. Peal shows an endpoint's secret once, when it creates it: the node
// keeps it in its static data, with the endpoint's id, to verify every
// delivery. A new activation replaces the endpoint the node kept, so one
// Peal disabled, or one whose settings changed, never lingers.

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

const sameMembers = (
  left: readonly string[],
  right: readonly string[]
): boolean =>
  left.length === right.length && left.every((entry) => right.includes(entry));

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
      endpoint.url === hooks.url &&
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

/** Deletes the endpoint the node kept, if Peal still has it, and forgets it. */
export const deleteEndpoint = async (hooks: EndpointHooks): Promise<void> => {
  const stored = readStoredEndpoint(hooks.data);

  if (stored !== undefined) {
    try {
      await hooks.request(
        { call: calls.deleteEndpoint, parameters: { webhookId: stored.id } },
        ignoreAnswer
      );
    } catch (error) {
      // An endpoint already deleted in Peal is what deleting asked for.
      if (readHttpStatus(error) !== notFound) {
        throw hooks.apiError(errorDetailsOf(error));
      }
    }
  }

  delete hooks.data.endpointId;
  delete hooks.data.secret;
};

/**
 * Creates the endpoint, after deleting the one the node kept, and keeps its
 * id and secret. Answers whether Peal created it.
 */
export const createEndpoint = async (
  hooks: EndpointHooks
): Promise<boolean> => {
  await deleteEndpoint(hooks);

  const body: IDataObject = {
    description: `n8n: ${hooks.workflowName}`.slice(0, 200),
    eventTypes: [...hooks.eventTypes],
    url: hooks.url,
  };

  // Without social accounts the endpoint hears every one.
  if (hooks.socialAccountIds.length > 0) {
    body.socialAccountIds = [...hooks.socialAccountIds];
  }

  const created = await hooks.request(
    { body, call: calls.createEndpoint },
    readCreatedEndpoint
  );

  if (created === undefined) {
    return false;
  }

  hooks.data.endpointId = created.id;
  hooks.data.secret = created.secret;

  return true;
};

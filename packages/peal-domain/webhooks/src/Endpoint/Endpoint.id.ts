import * as Schema from "effect/Schema";
import { EndpointIdText } from "peal-domain-shared/WebhookEvents";

/** An endpoint's id, drawn by whoever creates it. */
export const EndpointId = EndpointIdText.pipe(Schema.brand("EndpointId"));
export type EndpointId = typeof EndpointId.Type;

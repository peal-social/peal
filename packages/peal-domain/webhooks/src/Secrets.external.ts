import * as Domain from "@alchemy.run/domain";
import { EndpointId } from "./Endpoint/Endpoint.id.ts";

/**
 * Where endpoints' signing secrets and header values live, encrypted with
 * the same keyring as connected social accounts' tokens, out of every event. The
 * issuer (the server, before it sends a command) seals into it:
 *
 * - a secret, bound to `webhook:<endpointId>`, under a `SecretId`;
 * - a set of header values, each bound to the endpoint, its lower-cased
 *   name and the origin of the address it goes to, under a `HeaderSetId`;
 *   a value kept from the endpoint's current set is copied only when the
 *   origin is the same.
 *
 * The `Receivers` adapter opens them to send. The model only asks the
 * store to forget an endpoint: deleting what is gone does nothing.
 */
export class Secrets extends Domain.ExternalSystem(
  "Secrets",
  {
    /** Delete every secret and header set of an endpoint. */
    discard: { args: { endpointId: EndpointId }, success: {} },
  },
  { description: "The encrypted store of endpoints' signing secrets and header values." },
) {}

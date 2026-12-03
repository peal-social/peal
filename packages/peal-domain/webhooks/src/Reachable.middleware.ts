import * as Domain from "@alchemy.run/domain";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";

/**
 * Peal does not deliver to this address: its host is, or resolves to, an
 * address that is not public (`notPublic`), it does not resolve
 * (`unknownHost`), or it is Peal's own server (`ownServer`).
 */
export class UrlNotDeliverable extends Domain.Rejection(
  "UrlNotDeliverable",
  { reason: Schema.Literals(["notPublic", "unknownHost", "ownServer"]) },
  {
    httpApiStatus: 422,
    description:
      "Peal does not deliver to this address: it leads inside a private network, does not resolve, or is Peal itself.",
  },
) {}

/**
 * Checks the address a command gives an endpoint (`url`, when it has one)
 * before the command reaches its decision: the host must resolve, every
 * address it has must be public (or the host allowed by the operator), and
 * it must not be Peal's own origin. A lookup that fails for now passes:
 * the adapter checks again before every request. List it after `Session`
 * and `Audited`. The model's own rules (HTTPS, port, credentials, length)
 * are in `parseUrl`, which the decision applies.
 */
export class Reachable extends RpcMiddleware.Service<Reachable>()("Peal/Webhooks/Reachable", {
  error: UrlNotDeliverable,
}) {}

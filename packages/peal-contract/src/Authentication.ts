import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpApiSecurity from "effect/http-api/HttpApiSecurity";
import { IdempotencyKeyInUse, InvalidRequest, RateLimited } from "./Errors.ts";

/**
 * How a caller proves who it is: an API key, or an OAuth access token, as
 * `Authorization: Bearer <credential>`. The server's session reads it, and
 * the models judge what it may do: this declaration only puts the scheme in
 * the OpenAPI document, so clients generated from it send it.
 */
export class Authentication extends HttpApiMiddleware.Service<Authentication>()(
  "peal-contract/Authentication",
  {
    security: { bearer: HttpApiSecurity.bearer },
  },
) {}

/**
 * Turns a request the endpoint cannot read (a field missing or of another
 * type, a body that is no JSON) into `InvalidRequest`, with each problem and
 * its place, on every endpoint.
 */
export class RequestValidation extends HttpApiMiddleware.Service<RequestValidation>()(
  "peal-contract/RequestValidation",
  { error: InvalidRequest },
) {}

/**
 * The requests a key or an application may send a minute, counted per key
 * and per application on the server's database: past it, `RateLimited`
 * (429) with `Retry-After`; every answer says where the caller stands
 * (`RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`).
 *
 * Within the limit, a request that changes something under an
 * `Idempotency-Key` is checked against the key before the endpoint runs
 * (`Replay.ts`): the same request again gets the first answer back, and
 * while the first still runs, `IdempotencyKeyInUse` (409) with
 * `Retry-After`.
 */
export class RateLimit extends HttpApiMiddleware.Service<RateLimit>()("peal-contract/RateLimit", {
  error: [RateLimited, IdempotencyKeyInUse],
}) {}

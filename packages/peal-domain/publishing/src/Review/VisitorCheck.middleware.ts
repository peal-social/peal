import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { Visitor } from "./Visitor.context.ts";
import { VisitorRefused } from "./VisitorRefused.rejection.ts";

/**
 * Lets a visitor's write in, and provides who it comes from as `Visitor`.
 * The server implements it, in front of every command of `VisitorApi`:
 *
 * 1. Take the request's address as the server's proxy reports it, and keep
 *    only its SHA-256 under a secret salt of the server's: the address is
 *    never stored, logged or sent on.
 * 2. Where the server has captcha keys, check the request's captcha token;
 *    a missing or wrong one fails with `VisitorRefused` (`captchaRequired`).
 * 3. Provide `{ addressDigest }`. The command names the same digest and the
 *    current window (`windowOf`) so its decision can read the visitor's
 *    counts; a decision refuses one that names another (`unverified`).
 *
 * The counts themselves are the model's (`VisitorWindow`), so they hold
 * across processes and restarts.
 */
export class VisitorCheck extends RpcMiddleware.Service<VisitorCheck, { provides: Visitor }>()(
  "Peal/Publishing/VisitorCheck",
  {
    error: VisitorRefused,
  },
) {}

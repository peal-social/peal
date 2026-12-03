import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { AccountFacts } from "./AccountFacts.context.ts";

/**
 * Reads, before a member's switch reaches the social account, what the
 * decision needs of it: the social accounts model's `Access` view for the
 * command's `socialAccountId` (whose it is, its platform, its scopes,
 * whether it is turned off or waits for a reconnect) and the server's
 * switch for the platform's messages, and provides them as `AccountFacts`.
 * List it after `Session` and `Audited`. The server implements it.
 */
export class AccountLookup extends RpcMiddleware.Service<
  AccountLookup,
  { provides: AccountFacts }
>()("Peal/Inbox/AccountLookup") {}

import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { SiteAccount } from "./SiteAccount.context.ts";

/**
 * Looks up the account `CreateArticle` names (`accountId`) in the accounts
 * model before the command reaches its decision, and provides it as
 * `SiteAccount`. List it after `Session` and `Audited`.
 *
 * The server implements it with the accounts model's internal `Access`
 * view: `Found` with the account's workspace and platform when the account
 * is connected and its platform is a website (`SitePlatform`), `Missing`
 * otherwise. The decision checks the workspace; the platform is kept with
 * the article, since an account's platform never changes.
 */
export class Sites extends RpcMiddleware.Service<Sites, { provides: SiteAccount }>()("Peal/Articles/Sites") {}

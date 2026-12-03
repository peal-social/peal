import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { SiteSocialAccount } from "./SiteSocialAccount.context.ts";

/**
 * Looks up the social account `CreateArticle` names (`socialAccountId`) in the social accounts
 * model before the command reaches its decision, and provides it as
 * `SiteSocialAccount`. List it after `Session` and `Audited`.
 *
 * The server implements it with the social accounts model's internal `Access`
 * view: `Found` with the social account's workspace and platform when the social account
 * is connected and its platform is a website (`SitePlatform`), `Missing`
 * otherwise. The decision checks the workspace; the platform is kept with
 * the article, since a social account's platform never changes.
 */
export class Sites extends RpcMiddleware.Service<Sites, { provides: SiteSocialAccount }>()(
  "Peal/Blogs/Sites",
) {}

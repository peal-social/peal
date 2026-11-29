import * as HttpApi from "effect/http-api/HttpApi";
import { AuditLogsGroup } from "./AuditLogsGroup.ts";
import { ShortLinksGroup } from "./ShortLinksGroup.ts";

/**
 * Peal's public HTTP API, hand-shaped as the contract is: a group per
 * domain, each answering in its own response schemas, never the models'
 * replies as they are. Its OpenAPI document (`out/public-openapi.json`) is
 * what an SDK would be generated from. Its commands are audited where they
 * reach their model (`Audited`), as the CLI's and MCP's are.
 */
export class PublicApi extends HttpApi.make("PealPublic").add(ShortLinksGroup).add(AuditLogsGroup) {}

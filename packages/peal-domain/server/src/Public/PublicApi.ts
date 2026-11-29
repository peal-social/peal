import * as HttpApi from "effect/http-api/HttpApi";
import { ActivityGroup } from "./ActivityGroup.ts";
import { ActivityRecording } from "./ActivityRecording.ts";
import { ShortLinksGroup } from "./ShortLinksGroup.ts";

/**
 * Peal's public HTTP API, hand-shaped as the contract is: a group per
 * domain, each answering in its own response schemas, never the models'
 * replies as they are. Its OpenAPI document (`out/public-openapi.json`) is
 * what an SDK would be generated from.
 */
export class PublicApi extends HttpApi.make("PealPublic")
  .add(ShortLinksGroup)
  .add(ActivityGroup)
  .middleware(ActivityRecording) {}

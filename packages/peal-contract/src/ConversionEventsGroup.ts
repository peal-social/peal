import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import { SendConversionEventsResultSchema, SendConversionEventsSchema } from "./AdsSchemasC2.ts";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AdAccountNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdObjectNotFound,
  AdOperationUnsupported,
  AdReconnectNeeded,
  commandHeaders,
  workspaceErrors,
} from "./Errors.ts";
import { adNetworkWrites } from "./Replay.ts";

const networkErrors = [
  AdAccountNotFound,
  AdObjectNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdReconnectNeeded,
  AdOperationUnsupported,
] as const;

const docs = OpenApi.annotations({
  description:
    "Send deduplicated server-side conversion events (purchases, sign-ups, leads) to connected ad networks.",
  externalDocs: docsLink("/peal-api/ads#conversions-api", "Server-Side Conversions API"),
  override: tagLabel("Conversion events"),
});

/**
 * Deduplicated server-side Conversions API forwarding (`/api/v1/events`).
 */
export class ConversionEventsGroup extends HttpApiGroup.make("conversionEvents")
  .add(
    HttpApiEndpoint.post("sendConversionEvents", "/", {
      headers: commandHeaders,
      payload: SendConversionEventsSchema,
      success: SendConversionEventsResultSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Send server-side conversion events",
        description:
          "Deduplicates conversion events by `eventId`, normalizes and SHA-256 hashes all customer PII server-side before leaving Peal, forwards to Meta/Google/LinkedIn/TikTok/etc. (supporting `testEventCode`), and returns Event Match Quality feedback. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .annotateMerge(docs)
  .annotateMerge(adNetworkWrites)
  .prefix("/api/v1/events") {}

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type ContentType,
  contentTypeOf,
  formats,
  maxByteSize,
} from "peal-domain-media/Asset/Format";
import { PublicHttp } from "../Outbound/PublicHttp.ts";

/**
 * The most an import reads from an address: the largest a document or an
 * audio file may be. The guarded client holds an answer in memory, so a
 * larger video is uploaded, not imported.
 */
export const maxImportBytes = maxByteSize.document;

/** Why a file could not be fetched from its address; nothing was stored. */
export class ImportRefused extends Schema.TaggedError<
  ImportRefused,
  { readonly brand: unique symbol }
>()("ImportRefused", {
  reason: Schema.Literals(["refused", "unreachable", "tooLarge", "unsupportedType"]),
  contentType: Schema.optionalKey(Schema.String),
}) {}

/** What an address answered: its bytes and the type it named. */
export interface Fetched {
  readonly contentType: ContentType;
  readonly bytes: Uint8Array;
}

/**
 * Fetches a file to import from an address someone gave, through the
 * guarded client (`PublicHttp`): public HTTPS hosts only, no redirect
 * followed, one minute, at most {@link maxImportBytes} read. The type is the
 * one the answer names (its parameters dropped), and must be one media
 * stores; its size must fit its kind. The address, the headers and the
 * bytes are never logged.
 */
export const fetchForImport = (address: string) =>
  Effect.gen(function* () {
    const url = yield* Effect.try({
      try: () => new URL(address),
      catch: () => new ImportRefused({ reason: "refused" }),
    });
    const http = yield* PublicHttp;
    const answer = yield* http
      .send({
        url,
        method: "GET",
        headers: { accept: "*/*" },
        body: null,
        maxBytes: maxImportBytes + 1,
        timeout: "1 minute",
      })
      .pipe(
        Effect.catchTags({
          OutboundRefused: () => Effect.fail(new ImportRefused({ reason: "refused" })),
          TransportFailed: () => Effect.fail(new ImportRefused({ reason: "unreachable" })),
          OutboundTimedOut: () => Effect.fail(new ImportRefused({ reason: "unreachable" })),
        }),
      );
    if (answer.status !== 200) return yield* new ImportRefused({ reason: "unreachable" });
    if (answer.overflowed || answer.body.byteLength > maxImportBytes)
      return yield* new ImportRefused({ reason: "tooLarge" });
    const named = (answer.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    const contentType = contentTypeOf(named);
    if (contentType === undefined)
      return yield* new ImportRefused({ reason: "unsupportedType", contentType: named });
    if (answer.body.byteLength === 0) return yield* new ImportRefused({ reason: "unreachable" });
    if (answer.body.byteLength > maxByteSize[formats[contentType].kind])
      return yield* new ImportRefused({ reason: "tooLarge" });

    return { contentType, bytes: answer.body } satisfies Fetched;
  });

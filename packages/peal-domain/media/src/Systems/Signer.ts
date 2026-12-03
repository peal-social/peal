import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { ContentType } from "../Asset/Format.ts";
import type { Key } from "../Asset/Key.ts";

/**
 * A request the client sends as it is, straight to the bucket: the URL is a
 * bearer credential until `expiresAt`, so it is never logged, traced or
 * kept in an event.
 */
export const SignedRequest = Schema.Struct({
  method: Schema.Literals(["PUT", "GET"]),
  url: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
  expiresAt: Schema.DateTimeUtc,
});
export type SignedRequest = typeof SignedRequest.Type;

/**
 * Signs requests to the bucket with the server's credentials, which the
 * model never sees. A PUT for one request signs the content type, the exact
 * length and `if-none-match: *`, so a URL can neither store another size
 * nor replace a stored file; a part's PUT signs its exact length. Never a
 * presigned POST. Signing calls nothing: it is computed where it is asked.
 */
export class Signer extends Context.Service<
  Signer,
  {
    readonly upload: (request: {
      readonly key: Key;
      readonly contentType: ContentType;
      readonly byteSize: number;
      readonly expiresAt: DateTime.Utc;
    }) => Effect.Effect<SignedRequest>;
    readonly part: (request: {
      readonly key: Key;
      readonly uploadId: string;
      readonly partNumber: number;
      readonly byteSize: number;
      readonly expiresAt: DateTime.Utc;
    }) => Effect.Effect<SignedRequest>;
    /** A GET anyone holding it can fetch the file with: what a platform that fetches files is given. */
    readonly download: (request: {
      readonly key: Key;
      readonly expiresAt: DateTime.Utc;
    }) => Effect.Effect<SignedRequest>;
  }
>()("Peal/Media/Signer") {}

const until = (expiresAt: DateTime.Utc) => DateTime.toEpochMillis(expiresAt);

/** A signer for stories and tests: synthetic URLs that say what they sign, and nothing secret. */
export const MemorySigner = Layer.succeed(Signer, {
  upload: ({ key, contentType, byteSize, expiresAt }) =>
    Effect.succeed({
      method: "PUT" as const,
      url: `https://bucket.invalid/${key}?until=${until(expiresAt)}`,
      headers: {
        "content-type": contentType,
        "content-length": String(byteSize),
        "if-none-match": "*",
      },
      expiresAt,
    }),
  part: ({ key, uploadId, partNumber, byteSize, expiresAt }) =>
    Effect.succeed({
      method: "PUT" as const,
      url: `https://bucket.invalid/${key}?uploadId=${uploadId}&partNumber=${partNumber}&until=${until(expiresAt)}`,
      headers: { "content-length": String(byteSize) },
      expiresAt,
    }),
  download: ({ key, expiresAt }) =>
    Effect.succeed({
      method: "GET" as const,
      url: `https://bucket.invalid/${key}?until=${until(expiresAt)}`,
      headers: {},
      expiresAt,
    }),
});

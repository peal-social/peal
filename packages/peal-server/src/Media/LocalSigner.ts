import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Signer } from "peal-domain-media/Systems/Signer";

/**
 * Where the in-memory bucket takes files: the server's own test route,
 * `PUT /test/bucket/<key>` (`PEAL_LOCAL_BUCKET_URL`, else the local entry's
 * address). It signs nothing: the route is on only with the test routes.
 */
const localBucketUrl = Config.String("PEAL_LOCAL_BUCKET_URL").pipe(
  Config.withDefault("http://localhost:8787/test/bucket/"),
);

/**
 * The media model's `Signer` for the in-memory bucket: requests to the
 * test route that say what a signature would bind (the type, the exact
 * length, `if-none-match: *`), and carry no credential.
 */
export const LocalSigner = Layer.effect(
  Signer,
  Effect.map(localBucketUrl, (base) => {
    const url = (key: string, expiresAt: DateTime.Utc, query = "") =>
      `${base}${key}?until=${DateTime.toEpochMillis(expiresAt)}${query}`;
    return Signer.of({
      upload: ({ key, contentType, byteSize, expiresAt }) =>
        Effect.succeed({
          method: "PUT" as const,
          url: url(key, expiresAt),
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
          url: url(key, expiresAt, `&uploadId=${uploadId}&partNumber=${partNumber}`),
          headers: { "content-length": String(byteSize) },
          expiresAt,
        }),
      download: ({ key, expiresAt }) =>
        Effect.succeed({
          method: "GET" as const,
          url: url(key, expiresAt),
          headers: {},
          expiresAt,
        }),
    });
  }),
);

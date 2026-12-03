/**
 * Writes an object to a developer's S3 store and reads it back, through
 * the S3 API the server uses (`@distilled.cloud/s3`): `bun
 * scripts/storage.ts <endpoint>`, the App stack's `storage` output. The
 * bucket and the key pair are the development services' synthetic ones
 * (`src/Docker/Settings.ts`). Deletes the object after. Exits 1 if what
 * comes back is not what went in.
 */
import * as S3 from "@distilled.cloud/s3";
import { Credentials } from "@distilled.cloud/s3/Credentials";
import { Endpoint } from "@distilled.cloud/s3/Endpoint";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { devServices } from "../src/Docker/Settings.ts";

declare const process: { readonly argv: ReadonlyArray<string>; exit(code: number): never };

const endpoint = process.argv[2];
if (endpoint === undefined) {
  console.error("Usage: bun scripts/storage.ts <endpoint>");
  process.exit(2);
}

const client = Layer.mergeAll(
  FetchHttpClient.layer,
  Layer.succeed(Endpoint, Effect.succeed(endpoint)),
  Layer.succeed(
    Credentials,
    Effect.succeed({
      accessKeyId: Redacted.make(devServices.s3AccessKeyId),
      secretAccessKey: Redacted.make(devServices.s3SecretAccessKey),
      sessionToken: undefined,
      region: "us-east-1",
    }),
  ),
);

const Bucket = devServices.s3Bucket;
const Key = `storage-check/${Date.now()}.txt`;
const body = `synthetic object ${Key}`;

const program = Effect.gen(function* () {
  yield* S3.putObject({
    Bucket,
    Key,
    Body: new TextEncoder().encode(body),
    ContentType: "text/plain",
  });
  const read = yield* S3.getObject({ Bucket, Key });
  const chunks = read.Body === undefined ? [] : Array.from(yield* Stream.runCollect(read.Body));
  const text = chunks.map((chunk) => new TextDecoder().decode(chunk)).join("");
  yield* S3.deleteObject({ Bucket, Key });
  return text;
});

const text = await Effect.runPromise(program.pipe(Effect.provide(client)));
console.log(
  text === body ? `ok   ${Key} read back` : `FAIL ${Key} read back ${JSON.stringify(text)}`,
);
process.exit(text === body ? 0 : 1);

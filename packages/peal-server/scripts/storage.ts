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
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { devServices } from "../src/Docker/Settings.ts";

declare const process: { readonly argv: ReadonlyArray<string>; exitCode: number | undefined };

const client = (endpoint: string) =>
  Layer.mergeAll(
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

const check = Effect.gen(function* () {
  const Key = `storage-check/${yield* Clock.currentTimeMillis}.txt`;
  const body = `synthetic object ${Key}`;
  yield* S3.putObject({
    Bucket,
    Key,
    Body: new TextEncoder().encode(body),
    ContentType: "text/plain",
  });
  const read = yield* S3.getObject({ Bucket, Key });
  const collected = read.Body === undefined ? [] : yield* Stream.runCollect(read.Body);
  const chunks = Array.from(collected);
  const text = chunks.map((chunk) => new TextDecoder().decode(chunk)).join("");
  yield* S3.deleteObject({ Bucket, Key });
  if (text === body) {
    yield* Console.log(`ok   ${Key} read back`);
    return;
  }
  const quoted = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.String))(text);
  yield* Console.log(`FAIL ${Key} read back ${quoted}`);
  process.exitCode = 1;
});

const endpoint = process.argv[2];

Effect.gen(function* () {
  if (endpoint === undefined) {
    yield* Console.error("Usage: bun scripts/storage.ts <endpoint>");
    process.exitCode = 2;
    return;
  }
  yield* check.pipe(Effect.provide(client(endpoint)));
}).pipe(NodeRuntime.runMain);

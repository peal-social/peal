import * as S3 from "@distilled.cloud/s3";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { clientOf, type S3Services, type S3Settings } from "./S3Bucket.ts";

/**
 * The media folder's owner marker, `<prefix>media/.owner`: the database the
 * folder belongs to (its id), the Postgres cluster and timeline it ran on,
 * and the epoch of its last owned sweep.
 */
export const Marker = Schema.Struct({
  id: Schema.String,
  epoch: Schema.Int,
  system: Schema.String,
  timeline: Schema.Int,
  /**
   * The word of the stage's claim that wrote it (`PEAL_MEDIA_FOLDER_CLAIM`),
   * if one did: a database finding a marker that already carries the word
   * it was given claims nothing.
   */
  claim: Schema.optionalKey(Schema.String),
});
export type Marker = typeof Marker.Type;

const MarkerJson = Schema.fromJsonString(Marker);
const decodeMarker = Schema.decodeUnknownOption(MarkerJson);
const encodeMarker = (marker: Marker) => Schema.encodeEffect(MarkerJson)(marker).pipe(Effect.orDie);

/** The marker as read: what it says (none when it says nothing readable) and its version, for a conditional write. */
export interface MarkerRead {
  readonly marker: Option.Option<Marker>;
  readonly version: Option.Option<string>;
}

/** Where the marker is kept, relative to the prefix. Never a key the model writes (`media/<workspace>/…`). */
export const markerKey = "media/.owner";

/**
 * The marker in the bucket. Writes are conditional: `create` only where
 * none is, `replace` only over the version read; each answers whether it
 * wrote, and `replace` reads the marker back, for a store that ignores the
 * condition. Failures to reach the store are defects.
 */
export class MarkerStore extends Context.Service<
  MarkerStore,
  {
    readonly read: Effect.Effect<Option.Option<MarkerRead>>;
    readonly create: (marker: Marker) => Effect.Effect<boolean>;
    readonly replace: (marker: Marker, version: Option.Option<string>) => Effect.Effect<boolean>;
  }
>()("Peal/Media/MarkerStore") {}

/**
 * The object's ETag as the store made it. An S3 store's object ETags are
 * strong; Cloudflare's edge in front of R2 weakens the one a `GetObject`
 * answers (`W/"…"`) when it compresses the body, keeping the same value
 * (Cloudflare's "ETag headers" reference), while `If-Match` compares
 * strongly: with the `W/` kept, every replacement would be refused. The
 * tag comes from the same answer as the body, so it still names the
 * version that was read.
 */
const strongTag = (tag: string) => (tag.startsWith("W/") ? tag.slice(2) : tag);

const same = (one: Marker, other: Marker) =>
  one.id === other.id &&
  one.epoch === other.epoch &&
  one.system === other.system &&
  one.timeline === other.timeline;

/** The marker of an S3-compatible bucket, with the SDK, under the deployment's prefix. */
export const s3MarkerStore = (settings: S3Settings) =>
  Layer.effect(
    MarkerStore,
    Effect.gen(function* () {
      const services = yield* Effect.context<S3Services>();

      const Bucket = settings.bucket;
      const Key = `${settings.prefix}${markerKey}`;
      const run = <A, E, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(Effect.provide(services), Effect.orDie);
      const read = run(
        S3.getObject({ Bucket, Key }).pipe(
          Effect.flatMap((object) =>
            (object.Body === undefined
              ? Effect.succeed("")
              : object.Body.pipe(Stream.decodeText(), Stream.mkString)
            ).pipe(
              Effect.map((text) =>
                Option.some({
                  marker: decodeMarker(text),
                  version: Option.map(Option.fromUndefinedOr(object.ETag), strongTag),
                }),
              ),
            ),
          ),
          Effect.catchTag("NoSuchKey", () => Effect.succeed(Option.none<MarkerRead>())),
        ),
      );
      const write = (
        marker: Marker,
        condition: { readonly IfMatch?: string; readonly IfNoneMatch?: string },
      ) =>
        encodeMarker(marker).pipe(
          Effect.flatMap((Body) =>
            run(
              S3.putObject({
                Bucket,
                Key,
                Body,
                ContentType: "application/json",
                ...condition,
              }).pipe(
                Effect.as(true),
                Effect.catchTag(["PreconditionFailed", "ConditionalRequestConflict"], () =>
                  Effect.succeed(false),
                ),
              ),
            ),
          ),
        );
      return MarkerStore.of({
        read,
        create: (marker) => write(marker, { IfNoneMatch: "*" }),
        replace: (marker, version) =>
          write(
            marker,
            Option.match(version, { onNone: () => ({}), onSome: (tag) => ({ IfMatch: tag }) }),
          ).pipe(
            Effect.flatMap((wrote) =>
              wrote
                ? Effect.map(read, (found) =>
                    Option.exists(
                      Option.flatMap(found, (it) => it.marker),
                      (written) => same(written, marker),
                    ),
                  )
                : Effect.succeed(false),
            ),
          ),
      });
    }),
  ).pipe(Layer.provide(clientOf(settings)));

/** A marker in memory, with a version per write: for the tests, and the in-memory bucket. */
export const memoryMarkerStore = () => {
  let stored: { readonly text: string; readonly version: number } | undefined;
  let versions = 0;
  const read = Effect.sync(() =>
    stored === undefined
      ? Option.none<MarkerRead>()
      : Option.some({
          marker: decodeMarker(stored.text),
          version: Option.some(String(stored.version)),
        }),
  );
  const put = (text: string) => Effect.sync(() => void (stored = { text, version: ++versions }));
  return {
    layer: Layer.succeed(
      MarkerStore,
      MarkerStore.of({
        read,
        create: (marker) =>
          Effect.suspend(() =>
            stored === undefined
              ? encodeMarker(marker).pipe(Effect.flatMap(put), Effect.as(true))
              : Effect.succeed(false),
          ),
        replace: (marker, version) =>
          Effect.suspend(() =>
            Option.match(version, {
              onNone: () => encodeMarker(marker).pipe(Effect.flatMap(put), Effect.as(true)),
              onSome: (tag) =>
                stored !== undefined && String(stored.version) !== tag
                  ? Effect.succeed(false)
                  : encodeMarker(marker).pipe(Effect.flatMap(put), Effect.as(true)),
            }),
          ),
      }),
    ),
    /** For the tests: another writer's marker, or text that is none. */
    put: (marker: Marker | string) =>
      Predicate.isString(marker) ? put(marker) : encodeMarker(marker).pipe(Effect.flatMap(put)),
    remove: Effect.sync(() => void (stored = undefined)),
    peek: Effect.map(read, (found) => Option.flatMap(found, (it) => it.marker)),
  };
};

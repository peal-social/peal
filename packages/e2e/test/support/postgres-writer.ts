import { makePostgresSqlLayer, makeWriterFenceLayer } from "@peal/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";

/** The connections of a server, which claims the database as it starts. */
export const makePostgresWriterLayer = (
  databaseUrl: Redacted.Redacted,
  maxConnections?: number
) =>
  makeWriterFenceLayer({ onFenced: () => Effect.void }).pipe(
    Layer.provideMerge(makePostgresSqlLayer(databaseUrl, maxConnections))
  );

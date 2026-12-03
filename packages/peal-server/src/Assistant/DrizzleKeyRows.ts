import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, desc, eq, lte, ne } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { KeyRows } from "./ProviderKeys.ts";
import { keys } from "./schema.ts";

const decodeProvider = (value: unknown) =>
  Schema.decodeUnknownEffect(ProviderId)(value).pipe(Effect.orDie);

/** The {@link KeyRows} on Postgres (`assistant.keys`). A failed query is a defect. */
export const DrizzleKeyRows = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    KeyRows,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const scope = yield* Effect.scope;
      const run = <A, E2, R2>(query: Effect.Effect<A, E2, R2>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);
      const rowOf = (row: typeof keys.$inferSelect) =>
        decodeProvider(row.provider).pipe(
          Effect.map((provider) => ({
            workspaceId: WorkspaceId.make(row.workspaceId),
            provider,
            generation: row.generation,
            sealed: row.sealed,
            keyId: row.keyId,
            savedAt: row.savedAt,
          })),
        );
      return {
        insert: (row) =>
          run(
            db
              .insert(keys)
              .values({ ...row })
              .onConflictDoNothing()
              .returning({ generation: keys.generation }),
          ).pipe(Effect.map((inserted) => inserted.length > 0)),
        latest: (workspaceId, provider) =>
          run(
            db
              .select()
              .from(keys)
              .where(and(eq(keys.workspaceId, workspaceId), eq(keys.provider, provider)))
              .orderBy(desc(keys.generation))
              .limit(1),
          ).pipe(
            Effect.map((rows) =>
              Option.map(Option.fromUndefinedOr(rows[0]), (row) => row.generation),
            ),
          ),
        get: (workspaceId, provider, generation) =>
          run(
            db
              .select()
              .from(keys)
              .where(
                and(
                  eq(keys.workspaceId, workspaceId),
                  eq(keys.provider, provider),
                  eq(keys.generation, generation),
                  // A discarded key keeps its generation only.
                  ne(keys.sealed, ""),
                ),
              ),
          ).pipe(
            Effect.flatMap((rows) =>
              Effect.transposeOption(Option.map(Option.fromUndefinedOr(rows[0]), rowOf)),
            ),
          ),
        discard: (workspaceId, provider, upTo) =>
          run(
            db
              .update(keys)
              .set({ sealed: "", keyId: "" })
              .where(
                and(
                  eq(keys.workspaceId, workspaceId),
                  eq(keys.provider, provider),
                  ...(upTo === null ? [] : [lte(keys.generation, upTo)]),
                ),
              ),
          ).pipe(Effect.asVoid),
        remove: (workspaceId, provider) =>
          run(
            db
              .delete(keys)
              .where(and(eq(keys.workspaceId, workspaceId), eq(keys.provider, provider))),
          ).pipe(Effect.asVoid),
      };
    }),
  );

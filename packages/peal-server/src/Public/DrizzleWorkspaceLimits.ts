import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { desc, eq } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { workspaceLimits } from "./schema.ts";
import { WorkspaceLimits } from "./WorkspaceLimits.ts";

/** The {@link WorkspaceLimits} on Postgres (`api.workspace_limits`), one row per workspace. A failed query is a defect. */
export const DrizzleWorkspaceLimits = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    WorkspaceLimits,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const scope = yield* Effect.scope;
      const run = <A, E2, R2>(query: Effect.Effect<A, E2, R2>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);
      return WorkspaceLimits.of({
        get: (workspaceId) =>
          run(
            db
              .select()
              .from(workspaceLimits)
              .where(eq(workspaceLimits.workspaceId, workspaceId))
              .limit(1),
          ).pipe(Effect.map((rows) => Option.fromUndefinedOr(rows[0]))),
        set: (workspaceId, { perMinute, reason, setBy, setAt }) =>
          (perMinute === null
            ? run(db.delete(workspaceLimits).where(eq(workspaceLimits.workspaceId, workspaceId)))
            : run(
                db
                  .insert(workspaceLimits)
                  .values({ workspaceId, perMinute, reason, setBy, setAt })
                  .onConflictDoUpdate({
                    target: workspaceLimits.workspaceId,
                    set: { perMinute, reason, setBy, setAt },
                  }),
              )
          ).pipe(Effect.asVoid),
        list: run(db.select().from(workspaceLimits).orderBy(desc(workspaceLimits.setAt))),
      });
    }),
  );

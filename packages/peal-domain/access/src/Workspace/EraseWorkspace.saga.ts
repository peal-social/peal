import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Erasure } from "../Erasure/Erasure.external.ts";
import { workspaceSteps } from "../Erasure/Step.ts";
import { Digest } from "../Key/Digest.aggregate.ts";
import { KeyDigest } from "../Key/Digest.id.ts";
import { DropDigest } from "../Key/DropDigest.rewrite.ts";
import { DropKey } from "../Key/DropKey.rewrite.ts";
import { Key } from "../Key/Key.aggregate.ts";
import { KeyId } from "../Key/Key.id.ts";
import { Keys } from "../Key/Keys.view.ts";
import { DropSlug } from "./DropSlug.rewrite.ts";
import { DropWorkspace } from "./DropWorkspace.rewrite.ts";
import { Slug } from "./Slug.id.ts";
import { SlugClaim } from "./SlugClaim.aggregate.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** How long a model that answered `wait` is left before it is asked again. */
export const waitBetween = Duration.minutes(1);

/** What the run reads before it removes anything: the slug, the slugs it left and the keys, ids only. */
const Found = Schema.Struct({
  slug: Schema.NullOr(Slug),
  formerSlugs: Slug.pipe(Schema.Array, Schema.optionalKey),
  keys: Schema.Array(Schema.Struct({ keyId: KeyId, digest: Schema.NullOr(KeyDigest) })),
});

/**
 * Erases a deleted workspace from every model, then from this one.
 *
 * 1. `find` reads its slug, the slugs it left, which stayed its own, and
 *    its keys, by id, before anything goes.
 * 2. For each model in `workspaceSteps` (what sends first, billing last),
 *    `erase/<model>/<n>` asks the model to forget the workspace. A model
 *    that answers `wait` (a boost that may still spend) is asked again
 *    after `wait/<model>/<n>`, as long as it takes: nothing after it starts
 *    before it is done.
 * 3. Its keys and their digests, every slug it holds and itself are
 *    removed (`DropKey`, `DropDigest`, `DropSlug`, `DropWorkspace`), each
 *    waiting until every view has caught up; a slug is dropped only while
 *    this workspace holds it.
 *
 * Every step is stored: a run stopped at any point resumes after its last
 * finished step, and each step made again acts once (the models' commands
 * are named after the workspace; a rewrite runs under its step's id).
 * Nothing personal is in the run: ids and the models' answers only.
 */
export class EraseWorkspace extends Domain.Saga(
  "EraseWorkspace",
  { key: WorkspaceId, input: {} },
  {
    description:
      "Erases a deleted workspace from every model, what sends first, then from access itself.",
  },
) {}

export const EraseWorkspaceLive = EraseWorkspace.toLayer(
  Effect.gen(function* () {
    const erasure = yield* Erasure;
    const workspaces = yield* Workspace;
    const claims = yield* SlugClaim;
    const keys = yield* Key;
    const digests = yield* Digest;
    const listed = yield* Keys;

    return Effect.fn(function* ({ key }) {
      const found = yield* Activity.make({
        name: "find",
        success: Found,
        execute: Effect.gen(function* () {
          const workspace = yield* workspaces.get(key);
          const maybeKept = yield* listed.get(key).pipe(Effect.orDie);
          const kept = Option.getOrUndefined(maybeKept);
          const ids = Object.keys(kept?.keys ?? {}).map((id) => KeyId.make(id));
          const withDigests = yield* Effect.forEach(
            ids,
            (keyId) =>
              Effect.map(keys.get(keyId), (state) => ({
                keyId,
                digest: state._tag === "Created" ? state.digest : null,
              })),
            { concurrency: 1 },
          );

          const known = workspace._tag === "Active" || workspace._tag === "Deleted";
          return {
            slug: known ? workspace.slug : null,
            formerSlugs: known ? (workspace.formerSlugs ?? []) : [],
            keys: withDigests,
          };
        }),
      });

      for (const step of workspaceSteps) {
        for (let n = 1; ; n += 1) {
          const outcome = yield* Activity.make({
            name: `erase/${step}/${n}`,
            success: Schema.Literals(["done", "wait"]),
            execute: erasure.erase({ step, workspaceId: key }).pipe(Effect.orDie),
          });
          if (outcome === "done") break;
          yield* DurableClock.sleep({
            name: `wait/${step}/${n}`,
            duration: waitBetween,
            inMemoryThreshold: Duration.zero,
          });
        }
      }

      for (const each of found.keys) {
        yield* Activity.make({
          name: `drop-key/${each.keyId}`,
          execute: keys
            .rewrite(each.keyId, DropKey.make())
            .pipe(Effect.flatMap(keys.rewritten), Effect.orDie),
        });
        const digest = each.digest;
        if (digest !== null) {
          yield* Activity.make({
            name: `drop-digest/${each.keyId}`,
            execute: digests
              .rewrite(digest, DropDigest.make())
              .pipe(Effect.flatMap(digests.rewritten), Effect.orDie),
          });
        }
      }
      /** Frees `slug`, if this workspace holds it. */
      const freed = (slug: Slug) =>
        Effect.gen(function* () {
          const claim = yield* claims.get(SlugClaim.ref(slug));
          if (claim._tag !== "Held" || claim.workspaceId !== key) return;
          yield* claims.rewrite(slug, DropSlug.make()).pipe(Effect.flatMap(claims.rewritten));
        }).pipe(Effect.orDie);
      const slug = found.slug;
      if (slug !== null) yield* Activity.make({ name: "drop-slug", execute: freed(slug) });
      for (const former of found.formerSlugs ?? []) {
        yield* Activity.make({ name: `drop-slug/${former}`, execute: freed(former) });
      }
      yield* Activity.make({
        name: "drop-workspace",
        execute: workspaces
          .rewrite(key, DropWorkspace.make())
          .pipe(Effect.flatMap(workspaces.rewritten), Effect.orDie),
      });
    });
  }),
);

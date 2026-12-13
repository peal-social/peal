import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { Role } from "peal-domain-shared/Role";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Memberships } from "./Memberships.view.ts";
import { Slug } from "./Slug.id.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** One of a person's workspaces, as their lists show it. */
export const Belonging = Schema.Struct({
  workspaceId: WorkspaceId,
  name: Schema.String,
  slug: Slug,
  role: Role,
  /** Whether it requires two-step verification of its members. */
  twoStepRequired: Schema.Boolean,
});
export type Belonging = typeof Belonging.Type;

/**
 * Whose workspaces the caller may read, and which: a person signed in reads
 * their own, all of them in their browser's session or when they name no
 * workspace; a credential that acts in one workspace (an API key, an
 * application bound to one) reads that one alone, so it learns nothing of
 * its maker's others. Staff and the server are NotSignedIn.
 */
export const reader = Effect.fn(function* () {
  const actor = yield* CurrentActor;
  if (actor._tag === "Person") return { userId: actor.userId, only: Option.none<WorkspaceId>() };
  if (actor._tag === "Member") {
    return {
      userId: actor.userId,
      only:
        actor.via?._tag === "Session" ? Option.none<WorkspaceId>() : Option.some(actor.workspaceId),
    };
  }
  return yield* NotSignedIn.make();
});

type Workspaces = Context.Service.Shape<typeof Workspace>;

/** The workspace `workspaceId` as `userId` belongs to it now: none when it does not exist or they are not in it. */
export const belongingOf = (workspaces: Workspaces, workspaceId: WorkspaceId, userId: UserId) =>
  Effect.map(workspaces.get(Workspace.ref(workspaceId)), (state): Option.Option<Belonging> => {
    if (state._tag !== "Active") return Option.none();
    const role = state.members[userId];
    return role === undefined
      ? Option.none()
      : Option.some({
          workspaceId,
          name: state.name,
          slug: state.slug,
          role,
          twoStepRequired: state.twoStepRequired,
        });
  });

/**
 * Every workspace `userId` is a member of now, by name: the `Memberships`
 * view gives the ids, each workspace is read again, so one the person has
 * just left, which the view may not have applied yet, is not listed.
 */
export const belongingsOf = (
  memberships: Context.Service.Shape<typeof Memberships>,
  workspaces: Workspaces,
  userId: UserId,
) =>
  Effect.gen(function* () {
    const held = yield* memberships.get(userId).pipe(Effect.orDie);
    const ids = Object.keys(
      Option.match(held, { onNone: () => ({}), onSome: (v) => v.workspaces }),
    ).map((id) => WorkspaceId.make(id));
    const found = yield* Effect.forEach(ids, (id) => belongingOf(workspaces, id, userId), {
      concurrency: 8,
    });

    return found
      .flatMap((belonging) => (Option.isSome(belonging) ? [belonging.value] : []))
      .toSorted((a, b) => a.name.localeCompare(b.name) || (a.workspaceId < b.workspaceId ? -1 : 1));
  });

import { Effect, Option } from "effect";

import { AccessApi } from "#api/domain.ts";
import { homeWorkspaceOf } from "#shell/workspace-path.ts";

/**
 * The workspace `/` opens for the person the session is, read from the
 * access model's `Workspaces` (theirs, whatever this browser knows): the
 * one kept active while they are still in it, else their first; none for
 * someone in none, or when the server cannot be read. Staff acting as
 * someone land there, as the session they act in keeps no workspace
 * active.
 */
export const homeOfEffect = (active: string | null) =>
  Effect.gen(function* home() {
    const access = yield* AccessApi.Client;

    return yield* homeFrom(access.Workspaces({}), active);
  });

/** {@link homeOfEffect} from a listing of the person's workspaces. */
export const homeFrom = <E, R>(
  listing: Effect.Effect<
    { readonly workspaces: readonly { readonly workspaceId: string }[] },
    E,
    R
  >,
  active: string | null
) =>
  listing.pipe(
    Effect.map(({ workspaces }) =>
      Option.fromNullishOr(
        homeWorkspaceOf(
          workspaces.map(({ workspaceId }) => ({
            id: workspaceId,
            slug: workspaceId,
          })),
          active
        )?.id
      )
    ),
    Effect.timeout("5 seconds"),
    Effect.catchCause((cause) =>
      Effect.logWarning(
        "The person's workspaces could not be read",
        cause
      ).pipe(Effect.as(Option.none<string>()))
    )
  );

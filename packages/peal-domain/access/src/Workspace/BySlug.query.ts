import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Belonging, belongingOf, reader } from "./Belonging.ts";
import { Slug } from "./Slug.id.ts";
import { SlugClaim } from "./SlugClaim.aggregate.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * The workspace a slug names, for one of its members: what the web app
 * reads to open `/w/<slug>`. A slug the workspace has left still names it,
 * and the answer carries the slug it has now, so an old address leads on.
 * A slug no workspace holds and a workspace the caller is not in answer the
 * same WorkspaceNotFound: nobody learns that a workspace they are not in
 * exists.
 */
export class BySlug extends Domain.Query(
  "BySlug",
  {
    input: { slug: Slug },
    success: Belonging,
    middleware: [Session],
    rejects: [NotSignedIn, WorkspaceNotFound],
  },
  {
    description:
      "Finds one of your workspaces by its slug, or by a slug it had before: its id, name, current slug, your role in it and whether it requires two-step verification. A slug of a workspace you are not in answers as one that does not exist.",
  },
) {}

export const BySlugLive = BySlug.toLayer(
  Effect.gen(function* () {
    const claims = yield* SlugClaim;
    const workspaces = yield* Workspace;

    return Effect.fn(function* ({ slug }) {
      const { userId, only } = yield* reader();
      const claim = yield* claims.get(SlugClaim.ref(slug));
      if (claim._tag !== "Held") return yield* WorkspaceNotFound.make();
      if (Option.isSome(only) && only.value !== claim.workspaceId)
        return yield* WorkspaceNotFound.make();
      const found = yield* belongingOf(workspaces, claim.workspaceId, userId);
      if (Option.isNone(found)) return yield* WorkspaceNotFound.make();

      return found.value;
    });
  }),
);

import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Import } from "./Import.aggregate.ts";
import { ImportNotFound } from "./ImportNotFound.rejection.ts";
import { Progress, progressFold } from "./ImportState.ts";

/**
 * An import as its workspace's members follow it: who sent it, its rows,
 * and what became of each row sent so far: its post made, or what
 * refused it, with the refusal's fields. `done` once every row has its
 * outcome. Never the file's text.
 */
export class ImportProgress extends Domain.View(
  "ImportProgress",
  {
    from: [Import],
    key: Import,
    middleware: [Session],
    rejects: [MissingPermission, ImportNotFound],
    state: Progress,
    initial: { _tag: "Absent" },
    evolve: {
      ImportAccepted: (s, e, { at }) => progressFold.ImportAccepted(s, e, at),
      RowSent: (s, e) => progressFold.RowSent(s, e),
      RowRefused: (s, e) => progressFold.RowRefused(s, e),
    },
  },
  {
    description:
      "An import: who sent it, how many rows, and what became of each row sent so far (its post made, or what refused it); done once every row has its outcome. Needs post:read.",
  },
) {}

/** A member of the import's workspace with post:read; an import never accepted is not found. */
export const ImportProgressLive = ImportProgress.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Accepted")
        return yield* ImportNotFound.make({ importId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);

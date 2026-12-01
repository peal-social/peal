import { Duration, Effect, Option, Schedule } from "effect";
import { Reactivity } from "effect/reactivity";
import type { Progress } from "peal-domain-publishing/Import/ImportState";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { postsChanged } from "#publishing/atoms.ts";

import { checkResultOf, importResultOf } from "./import-result.ts";
import type { ImportResult, ImportUnreadable } from "./import-result.ts";

// A CSV import over the publishing model, which is the one reader of the
// file: the browser sends its text whole, under the import's key. The
// check is the model's dry run (`CheckImport`); the import is one command
// (`ImportPosts`), whose rows the model sends in order, each under a
// command id its key derives, and whose outcome the page follows
// (`ImportProgress`) until every row has one. Sent again under the same
// key, the same file is answered as the first time.

/** How long the page follows an import before saying it cannot tell. */
export const importFollowFor = Duration.minutes(2);

/** How often the page reads an import's progress while it runs. */
export const importReadEvery = Duration.millis(500);

type Accepted = Extract<Progress, { readonly _tag: "Accepted" }>;

const notYet = { _tag: "NotYet" } as const;

/**
 * An import's progress once every row has its outcome, read again every
 * `every` until then, one read at a time, for `within` at most: none when
 * it never finished, or was never accepted. Read over HTTP, never followed
 * over a live read: a browser's WebSocket carries no workspace, so the
 * server refuses it, which read as the member's role taken away.
 */
export const progressWhenDone = <E, R>(
  read: Effect.Effect<Progress | null, E, R>,
  every: Duration.Input,
  within: Duration.Input
): Effect.Effect<Option.Option<Accepted>, E, R> =>
  read.pipe(
    Effect.flatMap((progress) =>
      progress?._tag === "Accepted" && progress.done
        ? Effect.succeed(progress)
        : Effect.fail(notYet)
    ),
    Effect.retry({
      schedule: Schedule.spaced(every),
      while: (failure) => failure === notYet,
    }),
    Effect.timeoutOption(within),
    Effect.catchIf(
      (failure): failure is typeof notYet => failure === notYet,
      () => Effect.succeedNone
    )
  );

// The model's refusal of a file it cannot read, as the screen's state reads it.
const flat = (failure: {
  readonly fault: {
    readonly column: string | null;
    readonly problem: ImportUnreadable["problem"];
  };
}): ImportUnreadable => ({
  _tag: "ImportUnreadable",
  column: failure.fault.column,
  problem: failure.fault.problem,
});

/**
 * Checks a file under `key`: each row read and checked as a save would
 * check it, and against the rows before it; nothing is made.
 */
export const checkImport = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly key: string;
    readonly csv: string;
  }) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        publishing.CheckImport(
          {
            csv: input.csv,
            importKey: input.key,
            workspaceId: WorkspaceId.make(input.workspaceId),
          },
          inWorkspace(input.workspaceId)
        )
      ),
      Effect.map(({ rows }): ImportResult => checkResultOf(rows)),
      Effect.catchTag("ImportUnreadable", (failure) =>
        Effect.fail(flat(failure))
      )
    )
);

/**
 * Imports a file checked under `key`, then follows it until every row has
 * its outcome. A row the model refused is told, and the others are made;
 * a lost answer, or a role that no longer allows it, fails the whole
 * import, which a retry sends again under the same key.
 */
export const runImport = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly key: string;
    readonly csv: string;
  }) =>
    Effect.gen(function* importRows() {
      const publishing = yield* PublishingApi.Client;
      const options = inWorkspace(input.workspaceId);

      const { reply } = yield* sendOnce(
        (commandId) =>
          publishing.ImportPosts(
            {
              csv: input.csv,
              importKey: input.key,
              workspaceId: WorkspaceId.make(input.workspaceId),
            },
            { ...options, commandId, consistency: "strong" }
          ),
        `import:${input.key}`
      ).pipe(
        Effect.catchTag("ImportUnreadable", (failure) =>
          Effect.fail(flat(failure))
        )
      );

      const done = yield* progressWhenDone(
        publishing.ImportProgress.get(reply.importId, options),
        importReadEvery,
        importFollowFor
      );

      if (Option.isNone(done)) {
        return yield* Effect.fail({ _tag: "ImportNotFollowed" as const });
      }

      const result = importResultOf(done.value);

      return result === "forbidden"
        ? yield* Effect.fail({ _tag: "MissingPermission" as const })
        : result;
    }).pipe(Reactivity.mutation(postsChanged(input.workspaceId)))
);

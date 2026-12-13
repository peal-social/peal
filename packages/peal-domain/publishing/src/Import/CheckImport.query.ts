import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { admissionOf } from "../Approval/Admission.ts";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { subjectOf } from "../Approval/Subject.ts";
import { Fingerprints } from "../Duplicates/Fingerprints.aggregate.ts";
import { createPosts } from "../Permissions.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { Verdict, verdictOf } from "../Post/Verdict.ts";
import { namedBy } from "../Rules/Check.ts";
import { Directory } from "../Rules/Directory.external.ts";
import { planOf, repeatsWithin } from "./Batch.ts";
import { ImportId, ImportKey, importIdOf } from "./Import.id.ts";
import { ImportFile, ImportUnreadable, UnreadableRow } from "./ImportPosts.command.ts";

/** One row of a file, as the dry run found it: unreadable, or read and checked. */
export const CheckedRow = Schema.Union([
  Schema.TaggedStruct("Unreadable", UnreadableRow.fields),
  Schema.TaggedStruct("Read", {
    row: Schema.Int,
    /** The post the row makes, under the import's key. */
    postId: PostId,
    /** What sending the row's post would come to, every problem at once. */
    verdict: Verdict,
    /** The earlier row it repeats, near its time, on these social accounts; null for none. */
    repeats: Schema.NullOr(
      Schema.Struct({ earlier: Schema.Int, socialAccountIds: Schema.Array(SocialAccountId) }),
    ),
  }),
]);
export type CheckedRow = typeof CheckedRow.Type;

/**
 * Check a CSV file without importing it (a dry run), every problem of every
 * row at once: each row read by the model's reader (`planOf`), each read
 * row checked as `Validation` checks a post with a time, and each against
 * the rows before it (`repeatsWithin`). Under the key it will be imported
 * with, so a row whose post that key already made says so. Nothing is
 * recorded, claimed or held; `ImportPosts` decides again.
 */
export class CheckImport extends Domain.Query(
  "CheckImport",
  {
    input: { workspaceId: WorkspaceId, importKey: ImportKey, csv: ImportFile },
    success: Schema.Struct({ importId: ImportId, rows: Schema.Array(CheckedRow) }),
    middleware: [Session],
    rejects: [MissingPermission, ImportUnreadable],
  },
  {
    description:
      "Checks a CSV file of posts without importing it: every row that cannot be read, and for each row read, what sending its post would come to and any earlier row it repeats. Under the key the file will be imported with. Needs post:create.",
  },
) {}

export const CheckImportLive = CheckImport.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const settings = yield* Settings;
    const fingerprints = yield* Fingerprints;
    const directory = yield* Directory;

    return Effect.fn(function* (input) {
      yield* memberWith(createPosts, input.workspaceId);
      const planned = planOf(input.workspaceId, input.importKey, input.csv);
      if (Result.isFailure(planned))
        return yield* ImportUnreadable.make({ fault: planned.failure });
      const now = yield* DateTime.now;
      const read = planned.success.flatMap((row) => (row._tag === "Read" ? [row] : []));
      const named = read.map(({ command }) => namedBy(command.content, command.targets));
      const facts = yield* directory.lookUp({
        workspaceId: input.workspaceId,
        socialAccountIds: [...new Set(named.flatMap(({ socialAccountIds }) => socialAccountIds))],
        assetIds: [...new Set(named.flatMap(({ assetIds }) => assetIds))].map((id) =>
          MediaAssetId.make(id),
        ),
      });
      const approvals = (yield* settings.get(Settings.ref(input.workspaceId))).approvals;
      const repeated = repeatsWithin(
        read.map(({ item }) => item),
        now,
      );
      const fingerprintAccountIds = [
        ...new Set(
          read.flatMap(({ command }) =>
            command.allowDuplicate ? [] : command.targets.map((target) => target.socialAccountId),
          ),
        ),
      ];
      const fingerprintEntries = yield* Effect.forEach(
        fingerprintAccountIds,
        (socialAccountId) =>
          Effect.map(
            fingerprints.get(Fingerprints.ref(socialAccountId)),
            (state) => [socialAccountId, state] as const,
          ),
        { concurrency: 8 },
      );
      const fingerprintsByAccount = new Map(fingerprintEntries);
      const readIndexByRow = new Map(read.map((item, idx) => [item, idx] as const));
      const rows = yield* Effect.forEach(
        planned.success,
        (row) =>
          Effect.gen(function* () {
            if (row._tag === "Unreadable") {
              return {
                _tag: "Unreadable" as const,
                row: row.row,
                problems: [...row.problems],
                cellCount: row.cellCount,
              } satisfies CheckedRow;
            }
            const { command } = row;
            const post = yield* posts.get(Post.ref(command.postId));
            const own =
              post._tag === "Created" && post.workspaceId === input.workspaceId ? post : undefined;
            const admitted = yield* admissionOf(
              approvals,
              input.workspaceId,
              subjectOf(command.content, command.targets),
              own?.approvedSubject ?? null,
            );

            const kept = command.allowDuplicate
              ? []
              : command.targets.flatMap((target) => {
                  const state = fingerprintsByAccount.get(target.socialAccountId);
                  return state === undefined
                    ? []
                    : [{ socialAccountId: target.socialAccountId, state }];
                });
            const index = readIndexByRow.get(row) ?? -1;
            const repeat = repeated.find((each) => each.index === index);
            const earlier = repeat === undefined ? undefined : read[repeat.earlier];
            return {
              _tag: "Read" as const,
              row: row.row,
              postId: command.postId,
              verdict: verdictOf({
                postId: command.postId,
                workspaceId: input.workspaceId,
                content: command.content,
                targets: command.targets,
                when: command.when,
                queueId: command.queueId,
                allowDuplicate: command.allowDuplicate,
                post,
                queue: undefined,
                fingerprints: kept,
                facts,
                awaitsApproval: admitted.admission === "held",
                now,
              }),
              repeats:
                repeat === undefined || earlier === undefined
                  ? null
                  : { earlier: earlier.row, socialAccountIds: [...repeat.socialAccountIds] },
            } satisfies CheckedRow;
          }),
        { concurrency: 8 },
      );

      return { importId: importIdOf(input.workspaceId, input.importKey), rows };
    });
  }),
);

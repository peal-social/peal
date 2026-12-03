import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { DuplicateSocialAccount, PostExists } from "../Post/CreatePost.command.ts";
import {
  EmptyPart,
  NoSocialAccounts,
  PlanLimitReached,
  ScheduleInPast,
  SlotNeedsTime,
  SlotTaken,
} from "../Post/SchedulePost.command.ts";
import { DuplicatePost } from "../Post/SendPost.command.ts";
import { QueueHasNoRoom } from "../Queue/QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "../Queue/QueueNotFound.rejection.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { UnknownMedia } from "../Rules/UnknownMedia.rejection.ts";
import { UnknownSocialAccounts } from "../Rules/UnknownSocialAccounts.rejection.ts";
import { ImportId } from "./Import.id.ts";

/** Whoever imported the file is no longer a member of the workspace: the rows left are not sent. */
export const StarterGone = Schema.TaggedStruct("StarterGone", {});

/** Why a row's post was not made: what `SendPost` refused it for, with its fields, or the importer gone. */
export const RowRejection = Schema.Union([
  MissingPermission,
  PostExists,
  DuplicateSocialAccount,
  NoSocialAccounts,
  ScheduleInPast,
  SlotTaken,
  SlotNeedsTime,
  QueueNotFound,
  QueueHasNoRoom,
  PlanLimitReached,
  EmptyPart,
  UnknownSocialAccounts,
  UnknownMedia,
  ContentRejected,
  DuplicatePost,
  StarterGone,
]);
export type RowRejection = typeof RowRejection.Type;

/** A row's post was made (or, sent again, answered): it waits for its time, or for an approval. */
export class RowSent extends Domain.Event("RowSent", { row: Schema.Int, postId: PostId }) {}

/** A row's post was refused; the rows after it are sent all the same. */
export class RowRefused extends Domain.Event("RowRefused", {
  row: Schema.Int,
  postId: PostId,
  rejection: RowRejection,
}) {}

/** Record what became of one row. A row recorded already stays as it was. Sent by `Importing`. */
export class RecordRow extends Domain.Command(
  "RecordRow",
  {
    input: {
      importId: ImportId,
      row: Schema.Int,
      postId: PostId,
      rejection: Schema.NullOr(RowRejection),
    },
    events: [RowSent, RowRefused],
  },
  {
    description:
      "Records what became of one row of an import: its post made, or why it was refused.",
  },
) {}

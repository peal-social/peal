import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Starter } from "../Post/Behalf.ts";
import { ImportId, ImportKey } from "./Import.id.ts";

/**
 * The most characters one file holds. `maxImportRows` caps its rows; this
 * keeps a huge file out of a request, and out of the import's record.
 */
export const maxImportLength = 1_000_000;

/** A file's text, as a client read it: whole, unparsed. */
export const ImportFile = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxImportLength),
);

/** Why a file cannot be read as posts at all, and about which column (`ImportFault`). */
export const Fault = Schema.Struct({
  column: Schema.NullOr(Schema.String),
  problem: Schema.Literals([
    "empty",
    "missingColumn",
    "repeatedColumn",
    "strayQuote",
    "tooManyRows",
    "unknownColumn",
    "unterminatedQuote",
  ]),
});

/** A row that cannot be read: its cells' problems, or as many cells as the first line names. */
export const UnreadableRow = Schema.Struct({
  row: Schema.Int,
  problems: Schema.Array(
    Schema.Struct({ column: Schema.String, problem: Schema.Literals(["invalid", "missing"]) }),
  ),
  cellCount: Schema.NullOr(Schema.Struct({ expected: Schema.Int, found: Schema.Int })),
});

/** A row sending what an earlier row sends to some of the same social accounts, near its time. */
export const RepeatedRow = Schema.Struct({
  row: Schema.Int,
  earlier: Schema.Int,
  socialAccountIds: Schema.Array(SocialAccountId),
});

/** The file cannot be read as posts at all. */
export class ImportUnreadable extends Domain.Rejection(
  "ImportUnreadable",
  { fault: Fault },
  {
    httpApiStatus: 400,
    description: "The file cannot be read as posts: see the fault's problem and column.",
  },
) {}

/** Some rows cannot be read: every one is listed, and nothing is imported. */
export class RowsUnreadable extends Domain.Rejection(
  "RowsUnreadable",
  { rows: Schema.Array(UnreadableRow) },
  {
    httpApiStatus: 400,
    description: "Some rows cannot be read; each is listed, and nothing is imported.",
  },
) {}

/** Some rows send what an earlier row sends, to the same social accounts, near its time. */
export class RowsRepeat extends Domain.Rejection(
  "RowsRepeat",
  { rows: Schema.Array(RepeatedRow) },
  {
    httpApiStatus: 409,
    description:
      "Some rows repeat an earlier row of the file; each is listed, and nothing is imported.",
  },
) {}

/** The key already named an import of another file. */
export class ImportKeyReused extends Domain.Rejection(
  "ImportKeyReused",
  { importId: ImportId },
  {
    httpApiStatus: 409,
    description: "This key already imported another file: send this one under a new key.",
  },
) {}

/**
 * A member's file was taken: its rows are made into posts in order, each
 * as the member is when it is sent. The file is kept as it was sent, and
 * read again by the same reader (`planOf`) when its rows are sent.
 */
export class ImportAccepted extends Domain.Event("ImportAccepted", {
  workspaceId: WorkspaceId,
  importKey: ImportKey,
  csv: ImportFile,
  digest: Schema.String,
  starter: Starter,
  rows: Schema.Int,
}) {}

/**
 * Import a CSV file of posts, one per row, under an idempotency key. The
 * model is the one reader of the file: a client sends its text whole.
 * Nothing is imported unless every row can be read and no row repeats an
 * earlier one; then each row is sent in order as `SendPost` (on the
 * member's behalf, as they are when it is sent), each under a command id
 * its key derives, and refused on its own (`ImportProgress` tells each
 * row). Sent again under the same key, the same file is answered as the
 * first time, and another file is refused.
 */
export class ImportPosts extends Domain.Command(
  "ImportPosts",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, importKey: ImportKey, csv: ImportFile },
    events: [ImportAccepted],
    rejects: [MissingPermission, ImportUnreadable, RowsUnreadable, RowsRepeat, ImportKeyReused],
    reply: { importId: ImportId, rows: Schema.Int },
  },
  {
    description:
      "Imports a CSV file of posts (columns text, social_accounts, at, and optionally media, time_zone, allow_duplicate, idempotency_key), up to 100 rows, under an idempotency key. Refused whole when the file or a row cannot be read, or a row repeats an earlier one; otherwise each row is sent in order and refused on its own, as ImportProgress tells. Check a file first with CheckImport. Needs post:create; each row needs what sending a post needs.",
  },
) {}

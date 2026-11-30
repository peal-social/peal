import * as Domain from "@alchemy.run/domain";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import * as Schema from "effect/Schema";
import { Metadata } from "./Metadata.ts";
import { UploadRejected } from "./RecordArrival.command.ts";
import { ProbeFailure } from "./State.ts";

/**
 * What reading a stored file gave: its metadata, why it could not be read,
 * or bytes of another format than declared (the probe never trusts a
 * declared type: it reads the first bytes).
 */
export const Reading = Schema.Union([
  Schema.TaggedStruct("Read", { metadata: Metadata }),
  Schema.TaggedStruct("Failed", { reason: ProbeFailure }),
  Schema.TaggedStruct("Contradicted", {}),
]);
export type Reading = typeof Reading.Type;

/** Probed: the file can go into posts. */
export class AssetReady extends Domain.Event("AssetReady", { metadata: Metadata }) {}

/**
 * The probe could not read the file. `unreadable` counts such reads in a
 * row; `final` says probing again cannot help.
 */
export class ProbeFailed extends Domain.Event("ProbeFailed", {
  reason: ProbeFailure,
  unreadable: Schema.Int,
  final: Schema.Boolean,
}) {}

/**
 * Report what the probe read of a stored file. Sent by `Probing`. A file not
 * waiting for its probe records nothing. A document of more pages than any
 * platform shows fails as `tooManyPages`, for good. Never refused.
 */
export class RecordProbe extends Domain.Command(
  "RecordProbe",
  {
    input: { assetId: MediaAssetId, reading: Reading },
    events: [AssetReady, ProbeFailed, UploadRejected],
  },
  { description: "Reports what the probe read of a stored file. Never refused." },
) {}

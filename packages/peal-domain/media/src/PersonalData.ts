import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type DataSubject, soleWorkspaces } from "peal-domain-shared/DataSubject";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { DetailsState } from "./Asset/Details.view.ts";

/** A file as a copy of someone's data holds it: as its members read it (`Details`), its name and description included. */
export const FileCopy = Schema.Struct({ assetId: MediaAssetId, file: DetailsState });
export type FileCopy = typeof FileCopy.Type;

/**
 * What the media library keeps of a person, for a copy of their data: the
 * files of the workspaces they alone belong to, each with its name, its
 * description, its type, size and status, never its bytes, which the
 * library downloads. A library keeps no maker, so a shared workspace's
 * files stay the team's.
 */
export const Section = Schema.Struct({ files: Schema.Array(FileCopy) });
export type Section = typeof Section.Type;

/** The files of the person's copy, among those read: those of a workspace that is theirs, not gone. */
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<FileCopy>): Section => {
  const sole = new Set<string>(soleWorkspaces(subject));
  return {
    files: read.filter(
      ({ file }) => file.workspaceId !== null && file.status !== null && sole.has(file.workspaceId),
    ),
  };
};

/** The media library's part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Media/PersonalData") {}

/** Over files held in memory, for stories and tests. */
export const memoryPersonalData = (files: ReadonlyArray<FileCopy>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, files)) }),
  );

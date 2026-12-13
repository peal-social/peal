import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { type FileCopy, PersonalData, sectionOf } from "peal-domain-media/PersonalData";
import { soleWorkspaces } from "peal-domain-shared/DataSubject";
import { AsPerson, orNothing } from "../Auth/AsPerson.ts";

/**
 * The media library's part of a person's copy of their data, read as
 * them: the library's list of each workspace they alone belong to
 * (`List`), each file as its members read it (`Details`).
 */
export const MediaPersonalDataLive = Layer.effect(
  PersonalData,
  Effect.gen(function* () {
    const client = yield* MediaApi.Client;
    const person = yield* AsPerson;

    const filesIn = (workspaceId: string) => {
      const headers = person.headers(workspaceId);
      return client.List.entries({}, { headers }).pipe(
        Stream.runCollect,
        Effect.flatMap((rows) =>
          Effect.forEach(
            rows,
            (row) =>
              client.Details.get(row.assetId, { headers }).pipe(
                Effect.map((file): ReadonlyArray<FileCopy> =>
                  file === null ? [] : [{ assetId: row.assetId, file }],
                ),
              ),
            { concurrency: 8 },
          ),
        ),
        Effect.map((found) => found.flat()),
        orNothing("media"),
      );
    };
    return PersonalData.of({
      of: (subject) =>
        Effect.forEach(soleWorkspaces(subject), filesIn, { concurrency: 1 }).pipe(
          Effect.map((found) => sectionOf(subject, found.flat())),
        ),
    });
  }),
);

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PersonalData, type PostCopy, sectionOf } from "peal-domain-publishing/PersonalData";
import { AsPerson, orNothing } from "../Auth/AsPerson.ts";

/**
 * Publishing's part of a person's copy of their data, read as them: each
 * workspace's posts (`List`), each as its members read it (`Details`),
 * kept by the model's rule (theirs, or of a workspace that is theirs).
 */
export const PublishingPersonalDataLive = Layer.effect(
  PersonalData,
  Effect.gen(function* () {
    const client = yield* PublishingApi.Client;
    const person = yield* AsPerson;

    const postsIn = (workspaceId: string) => {
      const headers = person.headers(workspaceId);
      return client.List.entries({}, { headers }).pipe(
        Stream.runCollect,
        Effect.flatMap((rows) =>
          Effect.forEach(
            rows,
            (row) =>
              client.Details.get(row.postId, { headers }).pipe(
                Effect.map((post): ReadonlyArray<PostCopy> =>
                  post === null ? [] : [{ postId: row.postId, post }],
                ),
              ),
            { concurrency: 8 },
          ),
        ),
        Effect.map((found) => found.flat()),
        orNothing("publishing"),
      );
    };
    return PersonalData.of({
      of: (subject) =>
        Effect.forEach(subject.workspaces, ({ workspaceId }) => postsIn(workspaceId), {
          concurrency: 1,
        }).pipe(Effect.map((found) => sectionOf(subject, found.flat()))),
    });
  }),
);

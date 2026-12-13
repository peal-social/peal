import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { type ArticleCopy, PersonalData, sectionOf } from "peal-domain-blogs/PersonalData";
import { AsPerson, orNothing } from "../Auth/AsPerson.ts";

/**
 * The blogs' part of a person's copy of their data, read as them: each
 * workspace's articles (`List`), each as its members read it (`Details`),
 * kept by the model's rule (theirs, or of a workspace that is theirs).
 */
export const BlogsPersonalDataLive = Layer.effect(
  PersonalData,
  Effect.gen(function* () {
    const client = yield* BlogsApi.Client;
    const person = yield* AsPerson;

    const articlesIn = (workspaceId: string) => {
      const headers = person.headers(workspaceId);
      return client.List.entries({}, { headers }).pipe(
        Stream.runCollect,
        Effect.flatMap((rows) =>
          Effect.forEach(
            rows,
            (row) =>
              client.Details.get(row.articleId, { headers }).pipe(
                Effect.map((article): ReadonlyArray<ArticleCopy> =>
                  article === null ? [] : [{ articleId: row.articleId, article }],
                ),
              ),
            { concurrency: 8 },
          ),
        ),
        Effect.map((found) => found.flat()),
        orNothing("blogs"),
      );
    };
    return PersonalData.of({
      of: (subject) =>
        Effect.forEach(subject.workspaces, ({ workspaceId }) => articlesIn(workspaceId), {
          concurrency: 1,
        }).pipe(Effect.map((found) => sectionOf(subject, found.flat()))),
    });
  }),
);

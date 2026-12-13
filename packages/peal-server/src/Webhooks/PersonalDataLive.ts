import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { soleWorkspaces } from "peal-domain-shared/DataSubject";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { type EndpointsCopy, PersonalData, sectionOf } from "peal-domain-webhooks/PersonalData";
import { AsPerson, orNothing } from "../Auth/AsPerson.ts";

/**
 * The webhooks' part of a person's copy of their data, read as them: the
 * endpoints of each workspace they alone belong to (`Endpoints`), which
 * hold no secret and no header's value.
 */
export const WebhooksPersonalDataLive = Layer.effect(
  PersonalData,
  Effect.gen(function* () {
    const client = yield* WebhooksApi.Client;
    const person = yield* AsPerson;

    return PersonalData.of({
      of: (subject) =>
        Effect.forEach(
          soleWorkspaces(subject),
          (workspaceId) =>
            client.Endpoints.get(workspaceId, { headers: person.headers(workspaceId) }).pipe(
              Effect.map((state): ReadonlyArray<EndpointsCopy> => [
                {
                  workspaceId: WorkspaceId.make(workspaceId),
                  endpoints: Object.values(state?.endpoints ?? {}),
                },
              ]),
              orNothing("webhooks"),
            ),
          { concurrency: 1 },
        ).pipe(Effect.map((found) => sectionOf(subject, found.flat()))),
    });
  }),
);

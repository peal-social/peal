import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import * as Automations from "peal-domain-automations/PersonalData";
import { soleWorkspaces } from "peal-domain-shared/DataSubject";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AsPerson, orNothing } from "../Auth/AsPerson.ts";

/** Automations section of a person's GDPR data copy, read as the person for sole workspaces. */
export const AutomationsPersonalDataLive = Layer.effect(
  Automations.PersonalData,
  Effect.gen(function* () {
    const client = yield* AutomationsApi.Client;
    const person = yield* AsPerson;

    const of = (workspaceId: WorkspaceId) =>
      client.ListAutomations.entries({}, { headers: person.headers(workspaceId) }).pipe(
        Stream.runCollect,
        Effect.map((automations): ReadonlyArray<Automations.WorkspaceAutomations> => [
          { workspaceId, automations },
        ]),
        orNothing("automations"),
      );
    return Automations.PersonalData.of({
      of: (subject) =>
        Effect.forEach(soleWorkspaces(subject), of, { concurrency: 1 }).pipe(
          Effect.map((found) => Automations.sectionOf(subject, found.flat())),
        ),
    });
  }),
);

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { soleWorkspaces } from "peal-domain-shared/DataSubject";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import {
  type AccountCopy,
  PersonalData,
  sectionOf,
} from "peal-domain-social-accounts/PersonalData";
import { AsPerson, orNothing } from "../Auth/AsPerson.ts";

/**
 * The social accounts' part of a person's copy of their data, read as
 * them: the roster of each workspace they alone belong to (`Roster`),
 * which holds no token.
 */
export const SocialAccountsPersonalDataLive = Layer.effect(
  PersonalData,
  Effect.gen(function* () {
    const client = yield* SocialAccountsApi.Client;
    const person = yield* AsPerson;

    return PersonalData.of({
      of: (subject) =>
        Effect.forEach(
          soleWorkspaces(subject),
          (workspaceId) =>
            client.Roster.get(workspaceId, { headers: person.headers(workspaceId) }).pipe(
              Effect.map((roster): ReadonlyArray<AccountCopy> =>
                Object.entries(roster?.accounts ?? {}).map(([socialAccountId, account]) => ({
                  workspaceId: WorkspaceId.make(workspaceId),
                  socialAccountId: SocialAccountId.make(socialAccountId),
                  account,
                })),
              ),
              orNothing("social accounts"),
            ),
          { concurrency: 1 },
        ).pipe(Effect.map((found) => sectionOf(subject, found.flat()))),
    });
  }),
);

import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import * as Ads from "peal-domain-ads/PersonalData";
import { deskId } from "peal-domain-agent/Desk.id";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import * as Agent from "peal-domain-agent/PersonalData";
import { InternalApi as AssistantInternalApi } from "peal-domain-assistant/InternalApi.api";
import * as Assistant from "peal-domain-assistant/PersonalData";
import { dayId } from "peal-domain-assistant/Request/Day.id";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import * as Inbox from "peal-domain-inbox/PersonalData";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { soleWorkspaces } from "peal-domain-shared/DataSubject";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AsPerson, orNothing } from "./AsPerson.ts";

// The parts of a person's copy of their data that the inbox, the ads, the
// agent and the assistant keep, each model's port (`PersonalData` in its
// package) read as the person, or, for the assistant's counts, which no
// member reads, in process for the workspaces they alone belong to.

/** The inbox's part, read as the person: each sole workspace's conversations and their messages. */
export const InboxPersonalDataLive = Layer.effect(
  Inbox.PersonalData,
  Effect.gen(function* () {
    const client = yield* InboxApi.Client;
    const person = yield* AsPerson;

    const of = (workspaceId: WorkspaceId) => {
      const headers = person.headers(workspaceId);
      return client.Conversations.entries({}, { headers }).pipe(
        Stream.runCollect,
        Effect.flatMap((conversations) =>
          Effect.forEach(
            conversations,
            (conversation) =>
              client.Messages.entries(
                { conversationId: conversation.conversationId },
                { headers },
              ).pipe(
                Stream.runCollect,
                Effect.map((messages): Inbox.ConversationCopy => ({ conversation, messages })),
              ),
            { concurrency: 4 },
          ),
        ),
        Effect.map((conversations): ReadonlyArray<Inbox.WorkspaceMessages> => [
          { workspaceId, conversations },
        ]),
        orNothing("inbox"),
      );
    };
    return Inbox.PersonalData.of({
      of: (subject) =>
        Effect.forEach(soleWorkspaces(subject), of, { concurrency: 1 }).pipe(
          Effect.map((found) => Inbox.sectionOf(subject, found.flat())),
        ),
    });
  }),
);

/** The ads' part, read as the person: each sole workspace's ad accounts and boosts. */
export const AdsPersonalDataLive = Layer.effect(
  Ads.PersonalData,
  Effect.gen(function* () {
    const client = yield* AdsApi.Client;
    const person = yield* AsPerson;

    const of = (workspaceId: WorkspaceId) => {
      const headers = person.headers(workspaceId);
      return Effect.all(
        {
          accounts: Stream.runCollect(client.Accounts.entries({}, { headers })),
          boosts: Stream.runCollect(client.Boosts.entries({}, { headers })),
        },
        { concurrency: 1 },
      ).pipe(
        Effect.map(({ accounts, boosts }): ReadonlyArray<Ads.WorkspaceAds> => [
          { workspaceId, accounts, boosts },
        ]),
        orNothing("ads"),
      );
    };
    return Ads.PersonalData.of({
      of: (subject) =>
        Effect.forEach(soleWorkspaces(subject), of, { concurrency: 1 }).pipe(
          Effect.map((found) => Ads.sectionOf(subject, found.flat())),
        ),
    });
  }),
);

/** The agent's part, read as the person: their own skills, in each of their workspaces. */
export const AgentPersonalDataLive = Layer.effect(
  Agent.PersonalData,
  Effect.gen(function* () {
    const client = yield* AgentApi.Client;
    const person = yield* AsPerson;

    return Agent.PersonalData.of({
      of: (subject) =>
        Effect.forEach(
          subject.workspaces,
          ({ workspaceId }) =>
            client.PersonalSkills.get(deskId(workspaceId, subject.userId), {
              headers: person.headers(workspaceId),
            }).pipe(
              Effect.map((list): ReadonlyArray<Agent.WorkspaceSkills> => [
                { workspaceId, skills: list?.skills ?? [] },
              ]),
              orNothing("agent"),
            ),
          { concurrency: 1 },
        ).pipe(Effect.map((found) => Agent.sectionOf(subject, found.flat()))),
    });
  }),
);

/**
 * The assistant's part: each sole workspace's daily counts over the last
 * `usageDaysCopied` days, read in process from the days of the pool it
 * shares (its paying workspace's, billing's `Payer`, or its own).
 */
export const AssistantPersonalDataLive = Layer.effect(
  Assistant.PersonalData,
  Effect.gen(function* () {
    const assistant = yield* AssistantInternalApi.Client;
    const billing = yield* BillingInternalApi.Client;

    const of = (workspaceId: WorkspaceId) =>
      Effect.gen(function* () {
        const payer = yield* billing.Payer.get(workspaceId, { atLeast: [] });
        const pool = payer?.customerId ?? workspaceId;
        const now = yield* DateTime.now;
        const today = DateTime.startOf(now, "day");
        const days = Array.from({ length: Assistant.usageDaysCopied }, (_, back) =>
          calendarDayOf(DateTime.subtract(today, { days: back })),
        );
        const read = yield* Effect.forEach(
          days,
          (day) =>
            assistant.Usage.get(dayId(pool, day), { atLeast: [] }).pipe(
              Effect.map((usage): Assistant.DayUsage => ({
                day,
                daily: usage?.daily[workspaceId] ?? 0,
                metered: usage?.metered[workspaceId] ?? 0,
                own: usage?.own[workspaceId] ?? 0,
              })),
            ),
          { concurrency: 8 },
        );

        return [{ workspaceId, days: read }] satisfies ReadonlyArray<Assistant.WorkspaceUsage>;
      }).pipe(orNothing("assistant"));
    return Assistant.PersonalData.of({
      of: (subject) =>
        Effect.forEach(soleWorkspaces(subject), of, { concurrency: 1 }).pipe(
          Effect.map((found) => Assistant.sectionOf(subject, found.flat())),
        ),
    });
  }),
);

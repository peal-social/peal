import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import * as Ads from "peal-domain-ads/PersonalData";
import * as Agent from "peal-domain-agent/PersonalData";
import * as Assistant from "peal-domain-assistant/PersonalData";
import * as AuditLogs from "peal-domain-audit-logs/PersonalData";
import * as Automations from "peal-domain-automations/PersonalData";
import * as Blogs from "peal-domain-blogs/PersonalData";
import * as Inbox from "peal-domain-inbox/PersonalData";
import { InternalApi as LegalInternalApi } from "peal-domain-legal/InternalApi.api";
import * as Media from "peal-domain-media/PersonalData";
import * as Notifications from "peal-domain-notifications/PersonalData";
import * as Publishing from "peal-domain-publishing/PersonalData";
import type { DataSubject } from "peal-domain-shared/DataSubject";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as SocialAccounts from "peal-domain-social-accounts/PersonalData";
import * as Webhooks from "peal-domain-webhooks/PersonalData";
import { AutomationsPersonalDataLive } from "../Automations/PersonalDataLive.ts";
import { BlogsPersonalDataLive } from "../Blogs/PersonalDataLive.ts";
import { MediaPersonalDataLive } from "../Media/PersonalDataLive.ts";
import { NotificationsPersonalDataLive } from "../Notifications/PersonalDataLive.ts";
import { PublishingPersonalDataLive } from "../Publishing/PersonalDataLive.ts";
import { SocialAccountsPersonalDataLive } from "../SocialAccounts/PersonalDataLive.ts";
import { WebhooksPersonalDataLive } from "../Webhooks/PersonalDataLive.ts";
import { AsPerson, asPerson } from "./AsPerson.ts";
import {
  AdsPersonalDataLive,
  AgentPersonalDataLive,
  AssistantPersonalDataLive,
  InboxPersonalDataLive,
} from "./MorePersonalData.ts";

// What each model keeps of a person, for their copy of their data (the
// right of access): each model's own port (`PersonalData` in its package),
// implemented here by reading as the person, assembled under the model's
// name. Sign-in's part (the account, its sessions and ways in) is the
// route's own (`Me.ts`).

/** The copy's sections, by model, each in its model's own schema. */
export const ModelsData = Schema.Struct({
  publishing: Publishing.Section,
  blogs: Blogs.Section,
  media: Media.Section,
  socialAccounts: SocialAccounts.Section,
  webhooks: Webhooks.Section,
  notifications: Notifications.Section,
  auditLogs: AuditLogs.Section,
  inbox: Inbox.Section,
  ads: Ads.Section,
  agent: Agent.Section,
  assistant: Assistant.Section,
  automations: Automations.Section,
  /** Whether a legal hold keeps the account's identification, never what it holds. */
  legal: Schema.Struct({
    hold: Schema.Struct({ held: Schema.Boolean, closedAt: Schema.NullOr(Schema.DateTimeUtc) }),
  }),
});
export type ModelsData = typeof ModelsData.Type;

const encode = Schema.encodeEffect(Schema.toCodecJson(ModelsData));

/** The encoded copy, by model: what the file spreads beside sign-in's part. */
const asSections = Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Unknown));

/** Each model's port, as the server implements it, reading as the person. */
export const personalDataLayers = Layer.mergeAll(
  PublishingPersonalDataLive,
  BlogsPersonalDataLive,
  MediaPersonalDataLive,
  SocialAccountsPersonalDataLive,
  WebhooksPersonalDataLive,
  NotificationsPersonalDataLive,
  AuditLogs.PersonalDataLive,
  InboxPersonalDataLive,
  AdsPersonalDataLive,
  AgentPersonalDataLive,
  AssistantPersonalDataLive,
  AutomationsPersonalDataLive,
);

/**
 * Whose copy it is: the person, and of each of their workspaces whether
 * they alone belong to it (access's `Members`, read as them). A workspace
 * whose members cannot be read counts as shared: the copy then gives only
 * what they made there.
 */
const subjectOf = (userId: UserId, workspaceIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const access = yield* AccessApi.Client;
    const person = yield* AsPerson;
    const workspaces = yield* Effect.forEach(
      workspaceIds,
      (id) =>
        access.Members.get(WorkspaceId.make(id), { headers: person.headers(id) }).pipe(
          Effect.map((roster) => ({
            workspaceId: WorkspaceId.make(id),
            alone: Object.keys(roster?.members ?? {}).length === 1,
          })),
          Effect.orElseSucceed(() => ({ workspaceId: WorkspaceId.make(id), alone: false })),
        ),
      { concurrency: 8 },
    );

    return { userId, workspaces } satisfies DataSubject;
  });

/** Every model's sections of the person's copy, as JSON. */
export const modelsData = (userId: UserId, workspaceIds: ReadonlyArray<string>, cookie: string) =>
  Effect.gen(function* () {
    const subject = yield* subjectOf(userId, workspaceIds);
    const data: ModelsData = yield* Effect.all(
      {
        publishing: Publishing.PersonalData.use((port) => port.of(subject)),
        blogs: Blogs.PersonalData.use((port) => port.of(subject)),
        media: Media.PersonalData.use((port) => port.of(subject)),
        socialAccounts: SocialAccounts.PersonalData.use((port) => port.of(subject)),
        webhooks: Webhooks.PersonalData.use((port) => port.of(subject)),
        notifications: Notifications.PersonalData.use((port) => port.of(subject)),
        auditLogs: AuditLogs.PersonalData.use((port) => port.of(subject)),
        inbox: Inbox.PersonalData.use((port) => port.of(subject)),
        ads: Ads.PersonalData.use((port) => port.of(subject)),
        agent: Agent.PersonalData.use((port) => port.of(subject)),
        assistant: Assistant.PersonalData.use((port) => port.of(subject)),
        automations: Automations.PersonalData.use((port) => port.of(subject)),
        legal: LegalInternalApi.Client.use((legal) =>
          legal.Held({ userId }).pipe(
            Effect.map((hold) => ({ hold })),
            Effect.orDie,
          ),
        ),
      },
      { concurrency: 4 },
    );
    return yield* encode(data).pipe(Effect.flatMap(asSections), Effect.orDie);
  }).pipe(Effect.provide(Layer.provideMerge(personalDataLayers, asPerson(cookie))));

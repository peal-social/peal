import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Layer from "effect/Layer";
import { PublicApi } from "peal-contract/PublicApi";
import { AdRulesGroupLive } from "./AdRulesGroupLive.ts";
import { AdsCreativesGroupLive } from "./AdsCreativesGroupLive.ts";
import { AdsGroupLive } from "./AdsGroupLive.ts";
import { AdsLeadsGroupLive } from "./AdsLeadsGroupLive.ts";
import { AdsTargetingGroupLive } from "./AdsTargetingGroupLive.ts";
import { AnalyticsGroupLive } from "./AnalyticsGroupLive.ts";
import { AnswersLive } from "./Answers.ts";
import { AuditLogsLive } from "./AuditLogs.ts";
import { AutomationsGroupLive } from "./AutomationsGroupLive.ts";
import { BroadcastsGroupLive } from "./BroadcastsGroupLive.ts";
import { CommentAutomationsGroupLive } from "./CommentAutomationsGroupLive.ts";
import {
  AdCommentsGroupLive,
  CommentsGroupLive,
  InboxPostsGroupLive,
} from "./CommentsGroupLive.ts";
import { ConnectGroupLive } from "./ConnectGroupLive.ts";
import { ContactsGroupLive, CustomFieldsGroupLive } from "./ContactsGroupLive.ts";
import { FeedsGroupLive } from "./FeedsGroupLive.ts";
import { InboxAnalyticsGroupLive } from "./InboxAnalyticsGroupLive.ts";
import { LabelsGroupLive } from "./LabelsGroupLive.ts";
import {
  QueuesGroupLive,
  SignaturesGroupLive,
  SocialAccountSetsGroupLive,
  TagsGroupLive,
} from "./LibraryGroupsLive.ts";
import { LookupsGroupLive } from "./LookupsGroupLive.ts";
import { MediaGroupLive } from "./MediaGroupLive.ts";
import { MentionsGroupLive } from "./MentionsGroupLive.ts";
import { MessagesGroupLive } from "./MessagesGroupLive.ts";
import { PublicMiddlewareLive } from "./Middleware.ts";
import { OAuthAppsGroupLive } from "./OAuthAppsGroupLive.ts";
import { PartnerWorkspacesGroupLive } from "./PartnerWorkspacesGroupLive.ts";
import { ApprovalsGroupLive, PendingApprovalsGroupLive, PostsGroupLive } from "./PostsGroupLive.ts";
import { RecyclingGroupLive } from "./RecyclingGroupLive.ts";
import { ReviewsGroupLive } from "./ReviewsGroupLive.ts";
import { SequencesGroupLive } from "./SequencesGroupLive.ts";
import { ShortLinksGroupLive } from "./ShortLinksGroupLive.ts";
import { ConnectLinksGroupLive, SocialAccountsGroupLive } from "./SocialAccountsGroupLive.ts";
import { ConversionEventsGroupLive, TrackingTagsGroupLive } from "./TrackingTagsGroupLive.ts";
import { ValidateGroupLive } from "./ValidateGroupLive.ts";
import { WebhooksGroupLive } from "./WebhooksGroupLive.ts";
import { WorkflowsGroupLive } from "./WorkflowsGroupLive.ts";
import { UsageGroupLive, WorkspaceGroupLive } from "./WorkspaceGroupsLive.ts";

/** Every group of the public API, with the middlewares it declares. */
export const PublicGroupsLive = Layer.mergeAll(
  WorkspaceGroupLive,
  PartnerWorkspacesGroupLive,
  SocialAccountsGroupLive,
  LookupsGroupLive,
  ConnectGroupLive,
  OAuthAppsGroupLive,
  ConnectLinksGroupLive,
  MediaGroupLive,
  PostsGroupLive,
  ValidateGroupLive,
  ApprovalsGroupLive,
  PendingApprovalsGroupLive,
  QueuesGroupLive,
  RecyclingGroupLive,
  FeedsGroupLive,
  TagsGroupLive,
  SignaturesGroupLive,
  SocialAccountSetsGroupLive,
  UsageGroupLive,
  ShortLinksGroupLive,
  AnalyticsGroupLive,
  InboxAnalyticsGroupLive,
  AdsGroupLive,
  AdsCreativesGroupLive,
  AdsTargetingGroupLive,
  AdsLeadsGroupLive,
  TrackingTagsGroupLive,
  ConversionEventsGroupLive,
  CommentsGroupLive,
  CommentAutomationsGroupLive,
  AdCommentsGroupLive,
  InboxPostsGroupLive,
  MessagesGroupLive,
  ReviewsGroupLive,
  MentionsGroupLive,
  LabelsGroupLive,
  ContactsGroupLive,
  CustomFieldsGroupLive,
  BroadcastsGroupLive,
  AutomationsGroupLive,
  SequencesGroupLive,
  WorkflowsGroupLive,
  AdRulesGroupLive,
  AuditLogsLive,
  WebhooksGroupLive,
).pipe(Layer.provideMerge(PublicMiddlewareLive));

/**
 * The public API served: its routes, its document at
 * `/api/v1/openapi.json`, and the answers layer, which covers every route
 * of the server (request ids, refused path spellings) and the public API's
 * own (version, deprecation, body limits, the error envelope).
 */
export const PublicApiLive = Layer.mergeAll(
  HttpApiBuilder.layer(PublicApi, { openapiPath: "/api/v1/openapi.json" }).pipe(
    Layer.provide(PublicGroupsLive),
  ),
  AnswersLive,
);

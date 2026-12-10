import * as HttpApi from "effect/http-api/HttpApi";
import * as OpenApi from "effect/http-api/OpenApi";
import { AdRulesGroup } from "./AdRulesGroup.ts";
import { AdsCreativesGroup } from "./AdsCreativesGroup.ts";
import { AdsGroup } from "./AdsGroup.ts";
import { AdsLeadsGroup } from "./AdsLeadsGroup.ts";
import { AdsTargetingGroup } from "./AdsTargetingGroup.ts";
import { AnalyticsGroup } from "./AnalyticsGroup.ts";
import { AuditLogsGroup } from "./AuditLogsGroup.ts";
import { Authentication, RateLimit, RequestValidation } from "./Authentication.ts";
import { AutomationsGroup } from "./AutomationsGroup.ts";
import { BroadcastsGroup } from "./BroadcastsGroup.ts";
import { CommentAutomationsGroup } from "./CommentAutomationsGroup.ts";
import { AdCommentsGroup, CommentsGroup, InboxPostsGroup } from "./CommentsGroup.ts";
import { ConnectGroup } from "./ConnectGroup.ts";
import { ContactsGroup, CustomFieldsGroup } from "./ContactsGroup.ts";
import { ConversionEventsGroup } from "./ConversionEventsGroup.ts";
import { docsLink } from "./docs-link.ts";
import { applyErrorEnvelope } from "./ErrorDocument.ts";
import { FeedsGroup } from "./FeedsGroup.ts";
import { InboxAnalyticsGroup } from "./InboxAnalyticsGroup.ts";
import { LabelsGroup } from "./LabelsGroup.ts";
import {
  QueuesGroup,
  SignaturesGroup,
  SocialAccountSetsGroup,
  TagsGroup,
} from "./LibraryGroups.ts";
import { LookupsGroup } from "./LookupsGroup.ts";
import { MediaGroup } from "./MediaGroup.ts";
import { MentionsGroup } from "./MentionsGroup.ts";
import { MessagesGroup } from "./MessagesGroup.ts";
import { OAuthAppsGroup } from "./OAuthAppsGroup.ts";
import { foldAnnotationMembers, plainNonEmptyArrays } from "./OpenApiShape.ts";
import { applyNumericLimitSchemas } from "./Page.ts";
import { PartnerWorkspacesGroup } from "./PartnerWorkspacesGroup.ts";
import { ApprovalsGroup, PendingApprovalsGroup, PostsGroup } from "./PostsGroup.ts";
import { RecyclingGroup } from "./RecyclingGroup.ts";
import { applyReplayExceptions } from "./Replay.ts";
import { ReviewsGroup } from "./ReviewsGroup.ts";
import { SequencesGroup } from "./SequencesGroup.ts";
import { ShortLinksGroup } from "./ShortLinksGroup.ts";
import { ConnectLinksGroup, SocialAccountsGroup } from "./SocialAccountsGroup.ts";
import { TrackingTagsGroup } from "./TrackingTagsGroup.ts";
import { ValidateGroup } from "./ValidateGroup.ts";
import { apiVersion } from "./Version.ts";
import { WebhookEventSchema } from "./WebhookEvents.ts";
import { WebhooksGroup } from "./WebhooksGroup.ts";
import { WorkflowsGroup } from "./WorkflowsGroup.ts";
import { UsageGroup, WorkspaceGroup } from "./WorkspaceGroups.ts";

/**
 * Peal's public HTTP API, hand-shaped: a group per resource outside
 * developers use, each answering in its own schemas, never the models'
 * replies as they are. The server's handlers call the models' Apis in
 * process. Its OpenAPI document (`out/openapi.json`) is what the TypeScript
 * SDK is generated from and the docs' reference renders. Its commands are
 * audited where they reach their model (`Audited`), as the CLI's and MCP's
 * are.
 */
const PublicApiBase = HttpApi.make("PealPublic")
  .add(WorkspaceGroup)
  .add(PartnerWorkspacesGroup)
  .add(SocialAccountsGroup)
  .add(LookupsGroup)
  .add(ConnectGroup)
  .add(OAuthAppsGroup)
  .add(ConnectLinksGroup)
  .add(MediaGroup)
  .add(PostsGroup)
  .add(ValidateGroup)
  .add(ApprovalsGroup)
  .add(PendingApprovalsGroup)
  .add(QueuesGroup)
  .add(RecyclingGroup)
  .add(FeedsGroup)
  .add(TagsGroup)
  .add(SignaturesGroup)
  .add(SocialAccountSetsGroup)
  .add(UsageGroup)
  .add(ShortLinksGroup)
  .add(AnalyticsGroup)
  .add(InboxAnalyticsGroup)
  .add(AdsGroup)
  .add(AdsCreativesGroup)
  .add(AdsTargetingGroup)
  .add(AdsLeadsGroup)
  .add(TrackingTagsGroup)
  .add(ConversionEventsGroup)
  .add(CommentsGroup)
  .add(CommentAutomationsGroup)
  .add(InboxPostsGroup)
  .add(AdCommentsGroup)
  .add(MessagesGroup)
  .add(ReviewsGroup)
  .add(MentionsGroup)
  .add(LabelsGroup)
  .add(ContactsGroup)
  .add(CustomFieldsGroup)
  .add(BroadcastsGroup)
  .add(AutomationsGroup)
  .add(SequencesGroup)
  .add(WorkflowsGroup)
  .add(AdRulesGroup)
  .add(AuditLogsGroup)
  .add(WebhooksGroup)
  .middleware(RequestValidation)
  .middleware(Authentication)
  .middleware(RateLimit)
  .annotate(HttpApi.AdditionalSchemas, [WebhookEventSchema])
  .annotateMerge(
    OpenApi.annotations({
      title: "Peal API",
      version: apiVersion,
      description:
        'Schedule posts across social networks, upload their media, read what went out, and have Peal send your server the workspace\'s events. Every request sends an API key as `Authorization: Bearer <key>`, acts in the key\'s workspace (or the one `Peal-Workspace` names), and may send `Peal-Version`. Errors share one envelope: `_tag`, `code`, `message`, `requestId`. An answer of a status an operation does not declare carries `_tag: "HttpError"` and `code: "http_<status>"`, so code that switches on `code` needs a default branch.',
      license: { name: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" },
      externalDocs: docsLink("/peal-api", "PealAPI developer docs"),
      servers: [{ url: "https://app.peal.social", description: "Peal Cloud" }],
    }),
  );

// An API holds one OpenAPI transform: each step of the document is composed
// into this one function, innermost first, the error envelope last.
export class PublicApi extends PublicApiBase.annotate(OpenApi.Transform, (spec) =>
  applyErrorEnvelope(
    plainNonEmptyArrays(
      foldAnnotationMembers(
        applyReplayExceptions(PublicApiBase, applyNumericLimitSchemas(PublicApiBase, spec)),
      ),
    ),
  ),
) {}

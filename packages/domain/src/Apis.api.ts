import * as Domain from "@alchemy.run/domain";
import type * as DomainAi from "@alchemy.run/domain/Ai";
import type * as DomainCli from "@alchemy.run/domain/Cli";
import * as DomainHttp from "@alchemy.run/domain/Http";
import * as HttpApi from "effect/http-api/HttpApi";
import * as OpenApi from "effect/http-api/OpenApi";
import { Peal } from "./Peal.model.ts";

/**
 * Unified Peal V2 Domain Api — single source of truth for:
 * - HTTP JSON + OpenAPI 3.1 + SSE live reads (`@alchemy.run/domain/Http`)
 * - Terminal CLI (`@alchemy.run/domain/Cli`)
 * - Remote MCP server (`@alchemy.run/domain/Ai`)
 * - Effect UI client bindings (`@alchemy.run/domain/EffectUI`)
 */
export class PealApi extends Domain.Api(
  "Peal",
  { model: Peal },
  {
    description:
      "Peal social media scheduling (8 networks) and Meta/Google Ads control plane for teams and AI agents.",
  },
) {}

/**
 * Explicit allowlist of commands, reads, and SSE watches exposed over HTTP & OpenAPI (`/v1/...`).
 * Nothing is published unless listed here.
 */
export const pealHttpExpose = [
  "CreateWorkspace",
  "RenameWorkspace",
  "InviteMember",
  "AcceptInvitation",
  "RevokeInvitation",
  "ChangeMemberRole",
  "RemoveMember",
  "EraseWorkspace",
  "IssueApiKey",
  "RevokeApiKey",
  "WorkspaceMembers.get",
  "WorkspaceKeys.get",
  "ConnectSocialAccount",
  "DisconnectSocialAccount",
  "SetXAnalyticsOptIn",
  "CreateConnectLink",
  "RevokeConnectLink",
  "WorkspaceConnections.get",
  "WorkspaceConnections.watch",
  "InitializeBilling",
  "ChangePlanTier",
  "CancelSubscription",
  "RemovePaymentMethod",
  "ConfigureXGuardrail",
  "WorkspaceEntitlements.get",
  "ReserveMediaUpload",
  "MarkMediaReady",
  "DeleteMediaAsset",
  "CreatePost",
  "UpdatePost",
  "SubmitPostForReview",
  "ReviewPost",
  "SchedulePost",
  "CancelPost",
  "ConfigureQueueSlots",
  "RegisterWebhookEndpoint",
  "RevokeWebhookEndpoint",
  "WorkspacePosts.get",
  "WorkspacePosts.watch",
  "CreateReviewBatch",
  "RecordReviewDecision",
  "RevokeReviewBatch",
  "WorkspaceReviews.get",
  "ConnectAdAccount",
  "ConfigureAdAccountWrites",
  "DisconnectAdAccount",
  "ProposeAdChange",
  "ApproveAdChange",
  "RejectAdChange",
  "RollbackAdChange",
  "WorkspaceAds.get",
  "WorkspaceAds.watch",
  "RecordOrganicPostMetrics",
  "RecordPaidCampaignSnapshot",
  "WorkspaceAnalytics.get",
] as const satisfies readonly DomainHttp.Exposable<typeof PealApi>[];

/**
 * Explicit allowlist of once-returning commands & views exposed in the `peal` CLI (`toCli`).
 */
export const pealCliExpose = [
  "CreateWorkspace",
  "RenameWorkspace",
  "InviteMember",
  "AcceptInvitation",
  "RevokeInvitation",
  "ChangeMemberRole",
  "RemoveMember",
  "EraseWorkspace",
  "IssueApiKey",
  "RevokeApiKey",
  "WorkspaceMembers.get",
  "WorkspaceKeys.get",
  "ConnectSocialAccount",
  "DisconnectSocialAccount",
  "SetXAnalyticsOptIn",
  "CreateConnectLink",
  "RevokeConnectLink",
  "WorkspaceConnections.get",
  "InitializeBilling",
  "ChangePlanTier",
  "CancelSubscription",
  "RemovePaymentMethod",
  "ConfigureXGuardrail",
  "WorkspaceEntitlements.get",
  "ReserveMediaUpload",
  "MarkMediaReady",
  "DeleteMediaAsset",
  "CreatePost",
  "UpdatePost",
  "SubmitPostForReview",
  "ReviewPost",
  "SchedulePost",
  "CancelPost",
  "ConfigureQueueSlots",
  "RegisterWebhookEndpoint",
  "RevokeWebhookEndpoint",
  "WorkspacePosts.get",
  "CreateReviewBatch",
  "RecordReviewDecision",
  "RevokeReviewBatch",
  "WorkspaceReviews.get",
  "ConnectAdAccount",
  "ConfigureAdAccountWrites",
  "DisconnectAdAccount",
  "ProposeAdChange",
  "ApproveAdChange",
  "RejectAdChange",
  "RollbackAdChange",
  "WorkspaceAds.get",
  "RecordOrganicPostMetrics",
  "RecordPaidCampaignSnapshot",
  "WorkspaceAnalytics.get",
] as const satisfies readonly DomainCli.Exposable<typeof PealApi>[];

/**
 * Explicit allowlist of MCP tools exposed to AI agents via `@alchemy.run/domain/Ai` (`toMcp`).
 *
 * Safety invariant: human-owner-only ad approval/rollback/write-config commands and
 * destructive workspace/billing commands (`ApproveAdChange`, `RejectAdChange`, `RollbackAdChange`,
 * `ConfigureAdAccountWrites`, `EraseWorkspace`, `CancelSubscription`, `RemovePaymentMethod`)
 * are structurally omitted so AI agents can NEVER invoke them.
 */
export const pealMcpExpose = [
  "WorkspaceMembers.get",
  "WorkspaceConnections.get",
  "WorkspaceEntitlements.get",
  "WorkspacePosts.get",
  "WorkspaceReviews.get",
  "ReserveMediaUpload",
  "MarkMediaReady",
  "CreatePost",
  "UpdatePost",
  "SubmitPostForReview",
  "SchedulePost",
  "CancelPost",
  "ConfigureQueueSlots",
  "CreateReviewBatch",
  "CreateConnectLink",
  "WorkspaceAnalytics.get",
  "WorkspaceAds.get",
  "ProposeAdChange",
  "RecordOrganicPostMetrics",
  "RecordPaidCampaignSnapshot",
] as const satisfies readonly DomainAi.Exposable<typeof PealApi>[];

/** Domain-derived HTTP surface (`group`, `api`, `layer`, `layerFor`). */
export const PealHttp = DomainHttp.toHttpApi(PealApi, {
  expose: pealHttpExpose,
});

/** Public HTTP API mounted under `/v1` for `/openapi.json` and `@peal-social/sdk` generation. */
export const PealPublicHttpApi = HttpApi.make("PealApi")
  .add(PealHttp.group.prefix("/v1"))
  .annotate(OpenApi.Title, "Peal V2 API")
  .annotate(OpenApi.Version, "2.0.0")
  .annotate(
    OpenApi.Description,
    "Open-source social media scheduling (8 networks) and Meta/Google Ads control plane for teams and AI agents.",
  );

/** Builds the canonical OpenAPI 3.1.0 document straight from `PealPublicHttpApi`. */
export const buildPealOpenApiDocument = (): OpenApi.OpenAPISpec =>
  OpenApi.fromApi(PealPublicHttpApi);

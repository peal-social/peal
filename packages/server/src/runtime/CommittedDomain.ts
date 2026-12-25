import type {
  AdAccountState,
  AdChangeProposalState,
  ApiKeyState,
  ConnectLinkState,
  MediaAssetState,
  PostState,
  ReviewBatchState,
  SocialAccountState,
  WebhookEndpointState,
  WorkspaceState,
} from "@peal/domain";
import {
  AdAccount,
  AdChangeProposal,
  ApiKey,
  ConnectLink,
  MediaAsset,
  Post,
  ReviewBatch,
  SocialAccount,
  WebhookEndpoint,
  Workspace,
} from "@peal/domain";
import type {
  AdAccountId,
  AdChangeProposalId,
  ApiKeyId,
  ConnectLinkId,
  MediaAssetId,
  PostId,
  ReviewBatchId,
  SocialAccountId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

type Read<Id, State> = (id: Id) => Effect.Effect<State>;

export interface CommittedDomainShape {
  readonly adAccount: Read<AdAccountId, AdAccountState>;
  readonly adChangeProposal: Read<AdChangeProposalId, AdChangeProposalState>;
  readonly apiKey: Read<ApiKeyId, ApiKeyState>;
  readonly connectLink: Read<ConnectLinkId, ConnectLinkState>;
  readonly mediaAsset: Read<MediaAssetId, MediaAssetState>;
  readonly post: Read<PostId, PostState>;
  readonly reviewBatch: Read<ReviewBatchId, ReviewBatchState>;
  readonly socialAccount: Read<SocialAccountId, SocialAccountState>;
  readonly webhookEndpoint: Read<WebhookEndpointId, typeof WebhookEndpointState.Type>;
  readonly workspace: Read<WorkspaceId, WorkspaceState>;
}

/**
 * Reads aggregates' current committed state in process: for the operational records that follow
 * them, and for requests about one of them. It checks no access: an id of another workspace is
 * answered as well, so whoever answers a caller compares `workspaceId` first.
 */
export class CommittedDomain extends Context.Service<CommittedDomain, CommittedDomainShape>()(
  "Peal/CommittedDomain",
) {}

export const CommittedDomainLive = Layer.effect(
  CommittedDomain,
  Effect.gen(function* () {
    const adAccounts = yield* AdAccount;
    const adChangeProposals = yield* AdChangeProposal;
    const apiKeys = yield* ApiKey;
    const connectLinks = yield* ConnectLink;
    const mediaAssets = yield* MediaAsset;
    const posts = yield* Post;
    const reviewBatches = yield* ReviewBatch;
    const socialAccounts = yield* SocialAccount;
    const webhookEndpoints = yield* WebhookEndpoint;
    const workspaces = yield* Workspace;

    return {
      adAccount: adAccounts.get,
      adChangeProposal: adChangeProposals.get,
      apiKey: apiKeys.get,
      connectLink: connectLinks.get,
      mediaAsset: mediaAssets.get,
      post: posts.get,
      reviewBatch: reviewBatches.get,
      socialAccount: socialAccounts.get,
      webhookEndpoint: webhookEndpoints.get,
      workspace: workspaces.get,
    };
  }),
);

import type {
  AdAccountState,
  AdChangeProposalState,
  ApiKeyState,
  ConnectLinkState,
  MediaAssetState,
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
  readonly reviewBatch: Read<ReviewBatchId, ReviewBatchState>;
  readonly socialAccount: Read<SocialAccountId, SocialAccountState>;
  readonly webhookEndpoint: Read<WebhookEndpointId, typeof WebhookEndpointState.Type>;
  readonly workspace: Read<WorkspaceId, WorkspaceState>;
}

/** Reads aggregates' current committed state in process, for the operational records that follow them. */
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
      reviewBatch: reviewBatches.get,
      socialAccount: socialAccounts.get,
      webhookEndpoint: webhookEndpoints.get,
      workspace: workspaces.get,
    };
  }),
);

import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ModelName, ProviderId } from "../Provider/Catalogue.ts";
import { Brief, FailureReason } from "./Brief.ts";
import { GenerationId } from "./Generation.id.ts";

/** The provider, the store or the media library refused, for this reason: the generation fails and says it. */
export class GenerationRefused extends Domain.Rejection(
  "GenerationRefused",
  { reason: FailureReason },
  { description: "The generation could not be made, for this reason." },
) {}

/**
 * The outside services that make what a generation asks for, in the
 * model's words: the workspace's video provider, or its composer, with its
 * own key. A plain external system: no language model's reasoning is
 * involved, only one paid call. The server implements `generate` over its
 * adapters (one per provider, the key opened from the store for the call
 * alone, every request through the outbound guard), checks the files the
 * brief names are ready and the workspace's room before it asks, waits
 * for the answer within the provider's limit, and keeps the result in the
 * workspace's media (marked as generated), answering its id.
 *
 * It is called once per generation, in the saga step that recorded the
 * call first, and is never retried: a provider asked twice may bill twice.
 * Every failure is answered as a reason, never with what the provider
 * said, the prompt, the captions, an address or the key.
 */
export class Generators extends Domain.ExternalSystem(
  "Generators",
  {
    generate: {
      args: {
        generationId: GenerationId,
        workspaceId: WorkspaceId,
        // The member who asked: what is made is kept in the workspace's media as theirs.
        requestedBy: UserId,
        brief: Brief,
        provider: ProviderId,
        model: ModelName,
        address: Schema.String,
        keyGeneration: Schema.Int,
      },
      success: { assetId: MediaAssetId },
      error: GenerationRefused,
    },
  },
  {
    description:
      "The workspace's video provider and slideshow composer, asked once per generation.",
  },
) {}

import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Attachments } from "../Systems/Attachments.external.ts";
import { Asset } from "./Asset.aggregate.ts";
import { AssetDeleted } from "./DeleteAsset.command.ts";

/**
 * Whenever a file is deleted, the drafts that show it lose it. Drafts never
 * hold a file, so they are told after, not asked before.
 */
export class Detachment extends Domain.Policy(
  "Detachment",
  { from: Asset, on: [AssetDeleted] },
  { description: "Takes a deleted file out of the drafts that show it." },
) {}

export const DetachmentLive = Detachment.toLayer(
  Effect.gen(function* () {
    const attachments = yield* Attachments;

    return Effect.fn(function* ({ source, event }) {
      yield* attachments.forget({ workspaceId: event.workspaceId, assetId: source.id });
    });
  }),
);

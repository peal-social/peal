import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Asset } from "./Asset.aggregate.ts";
import { UploadRejected } from "./RecordArrival.command.ts";
import { AssetReady, ProbeFailed } from "./RecordProbe.command.ts";

/**
 * Whenever an upload becomes ready, is refused, or cannot be read for
 * good, tell the workspace's webhook endpoints, keyed by the event.
 */
export class Announcing extends Domain.Policy(
  "Announcing",
  { from: Asset, on: [AssetReady, UploadRejected, ProbeFailed] },
  { description: "Tells the workspace's webhook endpoints that an upload is ready, or failed." },
) {}

export const AnnouncingLive = Announcing.toLayer(
  Effect.gen(function* () {
    const assets = yield* Asset;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event._tag === "ProbeFailed" && !event.final) return;
      const asset = yield* assets.get(source);
      if (asset._tag === "Absent") return;
      const told = {
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: asset.facts.workspaceId,
        occurredAt: envelope.at,
        assetId: source.id,
      };
      switch (event._tag) {
        case "AssetReady":
          return yield* announcements.announce({
            ...told,
            _tag: "Ready",
            contentType: asset.facts.contentType,
          });
        case "UploadRejected":
          return yield* announcements.announce({ ...told, _tag: "Failed", reason: event.reason });
        case "ProbeFailed":
          return yield* announcements.announce({ ...told, _tag: "Failed", reason: event.reason });
      }
    });
  }),
);

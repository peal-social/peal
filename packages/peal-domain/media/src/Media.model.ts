import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Announcing, AnnouncingLive } from "./Asset/Announcing.policy.ts";
import { Arrival, ArrivalLive } from "./Asset/Arrival.policy.ts";
import { Asset } from "./Asset/Asset.aggregate.ts";
import { AssetLedger, AssetLedgerLive } from "./Asset/AssetLedger.projection.ts";
import { Creation } from "./Asset/Creation.decision.ts";
import { Delivery, DeliveryLive } from "./Asset/Delivery.query.ts";
import { Detachment, DetachmentLive } from "./Asset/Detachment.policy.ts";
import { Details, DetailsLive } from "./Asset/Details.view.ts";
import { Download, DownloadLive } from "./Asset/Download.query.ts";
import { DropAsset } from "./Asset/DropAsset.rewrite.ts";
import { Expiry, ExpiryLive } from "./Asset/Expiry.policy.ts";
import { List, ListLive } from "./Asset/List.query.ts";
import { Opening, OpeningLive } from "./Asset/Opening.policy.ts";
import { Probing, ProbingLive } from "./Asset/Probing.policy.ts";
import { Removal, RemovalLive } from "./Asset/Removal.policy.ts";
import { Target, TargetLive } from "./Asset/Target.query.ts";
import { FolderRemoval, FolderRemovalLive } from "./Storage/FolderRemoval.policy.ts";
import { RoomRelease, RoomReleaseLive } from "./Storage/RoomRelease.policy.ts";
import { Storage } from "./Storage/Storage.aggregate.ts";
import { Usage, UsageLive } from "./Storage/Usage.view.ts";

/**
 * Peal's media: a workspace's files, declared, sent straight to the bucket,
 * checked, probed, described, held by the posts and articles on their way
 * with them, and deleted, within the storage the workspace's plan allows.
 */
export class Media extends Domain.Model(
  "Media",
  {
    aggregates: [Asset, Storage],
    decisions: [Creation],
    views: [Details, Usage],
    policies: [
      Expiry,
      Opening,
      Arrival,
      Probing,
      Removal,
      Detachment,
      RoomRelease,
      FolderRemoval,
      Announcing,
    ],
    projections: [AssetLedger],
    queries: [Target, Delivery, Download, List],
    rewrites: [DropAsset],
  },
  {
    description:
      "A workspace's files: uploads, their checks and probes, descriptions, holds and storage.",
  },
) {}

/**
 * The guarded views, the policies and the queries. They require the
 * `Bucket`, `Probe` and `Attachments` external systems, the `Signer` and
 * the `AssetIndex`.
 */
export const MediaHandlers = Layer.mergeAll(
  DetailsLive,
  UsageLive,
  ExpiryLive,
  OpeningLive,
  ArrivalLive,
  ProbingLive,
  RemovalLive,
  DetachmentLive,
  RoomReleaseLive,
  FolderRemovalLive,
  AnnouncingLive,
  TargetLive,
  DeliveryLive,
  DownloadLive,
  AssetLedgerLive,
  ListLive,
);

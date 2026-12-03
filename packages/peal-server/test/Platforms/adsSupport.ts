import * as DateTime from "effect/DateTime";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import type { Order } from "peal-domain-ads/Boost/BoostState";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Placed, Promoted } from "../../src/Ads/Placings.ts";

// What the ad networks' tests give `create`: a boost's order as the
// `Placing` view holds it, and the post it promotes. Synthetic only.

export const adsWorkspaceId = WorkspaceId.make("ws-ads-network");

export const orderOf = (overrides: Partial<Order> = {}): Order => ({
  workspaceId: adsWorkspaceId,
  adAccountId: adAccountIdOf(adsWorkspaceId, NetworkAccountId.make("meta:1234567890")),
  postId: PostId.make("post-synthetic"),
  targetId: PostTargetId.make("target-synthetic"),
  budget: { _tag: "Lifetime", amount: 2_000 },
  currency: Currency.make("EUR"),
  startsAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
  endsAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
  months: [],
  targeting: { countries: ["FR", "BE"], ageMin: 25, ageMax: 45 },
  beneficiary: "Synthetic Bakery",
  payer: "Synthetic Bakery SAS",
  requestedBy: "user-synthetic",
  timeZone: TimeZone.make("Europe/Paris"),
  ...overrides,
});

export const facebookPost: Promoted = {
  platform: "facebook",
  platformPostId: "1001_55",
  platformAccountId: "1001",
};

export const placingOf = (
  post: Promoted | null = facebookPost,
  order: Order = orderOf(),
): Placed => ({
  order,
  objects: { campaignId: null, adSetId: null, adId: null },
  specialAdCategory: "none",
  post,
});

import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { ClearDefaults, DefaultsCleared } from "../src/Defaults/ClearDefaults.command.ts";
import { Defaults } from "../src/Defaults/Defaults.aggregate.ts";
import { DefaultsNotFound } from "../src/Defaults/DefaultsNotFound.rejection.ts";
import { DefaultsSet, SetDefaults } from "../src/Defaults/SetDefaults.command.ts";
import { ContentRejected } from "../src/Rules/ContentRejected.rejection.ts";
import type { TargetOptions } from "../src/Rules/TargetOptions.ts";
import { as, mastodon, otherWs, scheduler, story, ws } from "./fixtures.ts";

// Synthetic ids and text only.

const defaults = Defaults.ref(mastodon);
const unlisted: TargetOptions = { platform: "mastodon", visibility: "unlisted" };
const set = (options: TargetOptions = unlisted, workspaceId = ws) =>
  SetDefaults.make({ socialAccountId: mastodon, workspaceId, options });

describe("a social account's default options", () => {
  it.effect("kept as given, in place of any before, unfinished as a draft's may be", () =>
    story(
      as(scheduler),
      Story.when(set()),
      Story.then(defaults, DefaultsSet.make({ workspaceId: ws, options: unlisted })),
      Story.replied({ kept: true }),
      Story.when(set({ platform: "mastodon" })),
      Story.then(
        defaults,
        DefaultsSet.make({ workspaceId: ws, options: { platform: "mastodon" } }),
      ),
    ),
  );

  it.effect("an option naming a file of the library is refused", () =>
    story(
      as(scheduler),
      Story.when(set({ platform: "instagram", coverMediaId: MediaAssetId.make("asset-cover") })),
      Story.rejected(
        ContentRejected.make({
          violations: [
            {
              _tag: "optionInvalid",
              socialAccountId: mastodon,
              platform: "instagram",
              field: "coverMediaId",
            },
          ],
        }),
      ),
    ),
  );

  it.effect("cleared, the social account has none; clearing none is not found", () =>
    story(
      Story.given(defaults, DefaultsSet.make({ workspaceId: ws, options: unlisted })),
      as(scheduler),
      Story.when(ClearDefaults.make({ socialAccountId: mastodon, workspaceId: ws })),
      Story.then(defaults, DefaultsCleared.make()),
      Story.replied({ kept: false }),
      Story.when(ClearDefaults.make({ socialAccountId: mastodon, workspaceId: ws })),
      Story.rejected(DefaultsNotFound.make({ socialAccountId: mastodon })),
    ),
  );

  it.effect("another workspace neither changes nor clears them", () =>
    story(
      Story.given(defaults, DefaultsSet.make({ workspaceId: ws, options: unlisted })),
      Story.provide(CurrentActor, member(otherWs, scheduler)),
      Story.when(set(unlisted, otherWs)),
      Story.rejected(DefaultsNotFound.make({ socialAccountId: mastodon })),
      Story.when(ClearDefaults.make({ socialAccountId: mastodon, workspaceId: otherWs })),
      Story.rejected(DefaultsNotFound.make({ socialAccountId: mastodon })),
    ),
  );

  it.effect("a member who may not change posts keeps no defaults", () =>
    story(
      as(["post:read"]),
      Story.when(set()),
      Story.rejected(MissingPermission.make({ permission: "post:update" })),
    ),
  );
});

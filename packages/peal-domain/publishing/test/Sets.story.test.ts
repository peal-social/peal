import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ContentRejected } from "../src/Rules/ContentRejected.rejection.ts";
import { Name, NameFreed, NameInUse, NameTaken } from "../src/Saved/Name.aggregate.ts";
import { nameKeyOf } from "../src/Saved/Name.id.ts";
import { LimitReached, Saved, Shelved, Unshelved } from "../src/Saved/Saved.aggregate.ts";
import {
  SocialAccountSetChanged,
  ChangeSocialAccountSet,
} from "../src/Set/ChangeSocialAccountSet.command.ts";
import {
  SocialAccountSetCreated,
  CreateSocialAccountSet,
  OptionsWithoutSocialAccount,
} from "../src/Set/CreateSocialAccountSet.command.ts";
import {
  SocialAccountSetRemoved,
  RemoveSocialAccountSet,
} from "../src/Set/RemoveSocialAccountSet.command.ts";
import type { SocialAccountOptions } from "../src/Set/SavedOptions.ts";
import { SocialAccountSet } from "../src/Set/SocialAccountSet.aggregate.ts";
import { SocialAccountSetId } from "../src/Set/SocialAccountSet.id.ts";
import { SocialAccountSetNotFound } from "../src/Set/SocialAccountSetNotFound.rejection.ts";
import { as, bluesky, mastodon, otherWs, scheduler, story, ws } from "./fixtures.ts";

// Synthetic ids and text only.

const setId = SocialAccountSetId.make("set-1");
const set = SocialAccountSet.ref(setId);
const saved = Saved.ref(ws);
const name = (text: string) => Name.ref(nameKeyOf(ws, "set", text));
const unlisted: SocialAccountOptions = {
  socialAccountId: mastodon,
  options: { platform: "mastodon", visibility: "unlisted" },
};
const both = [mastodon, bluesky];
const kept = SocialAccountSetCreated.make({
  workspaceId: ws,
  name: "Social",
  socialAccountIds: both,
  options: [unlisted],
});

const create = (
  over: Partial<{ name: string; options: ReadonlyArray<SocialAccountOptions> }> = {},
) =>
  CreateSocialAccountSet.make({
    setId,
    workspaceId: ws,
    name: over.name ?? "Social",
    socialAccountIds: both,
    options: over.options ?? [unlisted],
  });
const change = (
  over: Partial<{
    name: string;
    options: ReadonlyArray<SocialAccountOptions>;
    workspaceId: typeof ws;
  }> = {},
) =>
  ChangeSocialAccountSet.make({
    setId,
    workspaceId: over.workspaceId ?? ws,
    name: over.name ?? "Social",
    socialAccountIds: both,
    options: over.options ?? [unlisted],
  });

describe("saving a social account set", () => {
  it.effect(
    "a set keeps its social accounts and their options as given, under its name, and counts",
    () =>
      story(
        as(scheduler),
        Story.when(create()),
        Story.then(set, kept),
        Story.then(name("social"), NameTaken.make({ itemId: setId })),
        Story.then(saved, Shelved.make({ kind: "set", itemId: setId })),
        Story.replied({ name: "Social" }),
      ),
  );

  it.effect("a name another set has, whatever its case, is refused", () =>
    story(
      Story.given(name("social"), NameTaken.make({ itemId: "set-0" })),
      as(scheduler),
      Story.when(create({ name: "SOCIAL" })),
      Story.rejected(NameInUse.make({ name: "SOCIAL" })),
    ),
  );

  it.effect("a workspace keeps 50 sets", () =>
    story(
      Story.given(
        saved,
        ...Array.from({ length: 50 }, (_, n) =>
          Shelved.make({ kind: "set", itemId: `set-old-${n}` }),
        ),
      ),
      as(scheduler),
      Story.when(create()),
      Story.rejected(LimitReached.make({ kind: "set", maximum: 50 })),
    ),
  );

  it.effect("options for a social account the set does not hold are refused", () =>
    story(
      as(scheduler),
      Story.when(
        create({
          options: [
            { ...unlisted, socialAccountId: mastodon },
            {
              socialAccountId: SocialAccountId.make("social-account-x"),
              options: { platform: "x" },
            },
          ],
        }),
      ),
      Story.rejected(
        OptionsWithoutSocialAccount.make({
          socialAccountId: SocialAccountId.make("social-account-x"),
        }),
      ),
    ),
  );

  it.effect(
    "an option naming a file of the library is refused: a post started from it would depend on it",
    () =>
      story(
        as(scheduler),
        Story.when(
          create({
            options: [
              {
                socialAccountId: mastodon,
                options: {
                  platform: "youtube",
                  title: "A title",
                  thumbnailMediaId: MediaAssetId.make("asset-thumb"),
                },
              },
            ],
          }),
        ),
        Story.rejected(
          ContentRejected.make({
            violations: [
              {
                _tag: "optionInvalid",
                socialAccountId: mastodon,
                platform: "youtube",
                field: "thumbnailMediaId",
              },
            ],
          }),
        ),
      ),
  );

  it.effect("a member who may not change posts saves no set", () =>
    story(
      as(["post:read"]),
      Story.when(create()),
      Story.rejected(MissingPermission.make({ permission: "post:update" })),
    ),
  );
});

describe("changing and removing a social account set", () => {
  it.effect("renamed, a set lets its former name go", () =>
    story(
      Story.given(set, kept),
      Story.given(name("social"), NameTaken.make({ itemId: setId })),
      as(scheduler),
      Story.when(change({ name: "Fediverse", options: [] })),
      Story.then(
        set,
        SocialAccountSetChanged.make({
          name: "Fediverse",
          socialAccountIds: both,
          options: [],
          freedName: nameKeyOf(ws, "set", "Social"),
        }),
      ),
      Story.then(name("fediverse"), NameTaken.make({ itemId: setId })),
      Story.then(name("social"), NameFreed.make({ itemId: setId })),
    ),
  );

  it.effect("another workspace's set is not found", () =>
    story(
      Story.given(set, kept),
      as(scheduler),
      Story.when(change({ workspaceId: otherWs })),
      Story.rejected(SocialAccountSetNotFound.make({ setId })),
    ),
  );

  it.effect("removed, a set lets its name go and no longer counts", () =>
    story(
      Story.given(set, kept),
      Story.given(name("social"), NameTaken.make({ itemId: setId })),
      Story.given(saved, Shelved.make({ kind: "set", itemId: setId })),
      as(scheduler),
      Story.when(RemoveSocialAccountSet.make({ setId })),
      Story.then(set, SocialAccountSetRemoved.make({ freedName: nameKeyOf(ws, "set", "Social") })),
      Story.then(name("social"), NameFreed.make({ itemId: setId })),
      Story.then(saved, Unshelved.make({ kind: "set", itemId: setId })),
      Story.when(RemoveSocialAccountSet.make({ setId })),
      Story.rejected(SocialAccountSetNotFound.make({ setId })),
    ),
  );
});

import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { ContentRejected } from "../src/Rules/ContentRejected.rejection.ts";
import { Name, NameFreed, NameInUse, NameTaken } from "../src/Saved/Name.aggregate.ts";
import { nameKeyOf } from "../src/Saved/Name.id.ts";
import { LimitReached, Saved, Shelved, Unshelved } from "../src/Saved/Saved.aggregate.ts";
import { AccountSet } from "../src/Set/AccountSet.aggregate.ts";
import { AccountSetId } from "../src/Set/AccountSet.id.ts";
import { AccountSetNotFound } from "../src/Set/AccountSetNotFound.rejection.ts";
import { AccountSetChanged, ChangeAccountSet } from "../src/Set/ChangeAccountSet.command.ts";
import { AccountSetCreated, CreateAccountSet, OptionsWithoutAccount } from "../src/Set/CreateAccountSet.command.ts";
import { AccountSetRemoved, RemoveAccountSet } from "../src/Set/RemoveAccountSet.command.ts";
import type { AccountOptions } from "../src/Set/SavedOptions.ts";
import { as, bluesky, mastodon, otherWs, scheduler, story, ws } from "./fixtures.ts";

// Synthetic ids and text only.

const setId = AccountSetId.make("set-1");
const set = AccountSet.ref(setId);
const saved = Saved.ref(ws);
const name = (text: string) => Name.ref(nameKeyOf(ws, "set", text));
const unlisted: AccountOptions = { accountId: mastodon, options: { platform: "mastodon", visibility: "unlisted" } };
const both = [mastodon, bluesky];
const kept = new AccountSetCreated({ workspaceId: ws, name: "Social", accountIds: both, options: [unlisted] });

const create = (over: Partial<{ name: string; options: ReadonlyArray<AccountOptions> }> = {}) =>
  new CreateAccountSet({ setId, workspaceId: ws, name: over.name ?? "Social", accountIds: both, options: over.options ?? [unlisted] });
const change = (over: Partial<{ name: string; options: ReadonlyArray<AccountOptions>; workspaceId: typeof ws }> = {}) =>
  new ChangeAccountSet({
    setId,
    workspaceId: over.workspaceId ?? ws,
    name: over.name ?? "Social",
    accountIds: both,
    options: over.options ?? [unlisted],
  });

describe("saving an account set", () => {
  it.effect("a set keeps its accounts and their options as given, under its name, and counts", () =>
    story(
      as(scheduler),
      Story.when(create()),
      Story.then(set, kept),
      Story.then(name("social"), new NameTaken({ itemId: setId })),
      Story.then(saved, new Shelved({ kind: "set", itemId: setId })),
      Story.replied({ name: "Social" }),
    ),
  );

  it.effect("a name another set has, whatever its case, is refused", () =>
    story(
      Story.given(name("social"), new NameTaken({ itemId: "set-0" })),
      as(scheduler),
      Story.when(create({ name: "SOCIAL" })),
      Story.rejected(new NameInUse({ name: "SOCIAL" })),
    ),
  );

  it.effect("a workspace keeps 50 sets", () =>
    story(
      Story.given(saved, ...Array.from({ length: 50 }, (_, n) => new Shelved({ kind: "set", itemId: `set-old-${n}` }))),
      as(scheduler),
      Story.when(create()),
      Story.rejected(new LimitReached({ kind: "set", maximum: 50 })),
    ),
  );

  it.effect("options for an account the set does not hold are refused", () =>
    story(
      as(scheduler),
      Story.when(create({ options: [{ ...unlisted, accountId: mastodon }, { accountId: ChannelId.make("account-x"), options: { platform: "x" } }] })),
      Story.rejected(new OptionsWithoutAccount({ accountId: ChannelId.make("account-x") })),
    ),
  );

  it.effect("an option naming a file of the library is refused: a post started from it would depend on it", () =>
    story(
      as(scheduler),
      Story.when(
        create({
          options: [
            {
              accountId: mastodon,
              options: { platform: "youtube", title: "A title", thumbnailMediaId: MediaAssetId.make("asset-thumb") },
            },
          ],
        }),
      ),
      Story.rejected(
        new ContentRejected({
          violations: [{ _tag: "optionInvalid", accountId: mastodon, platform: "youtube", field: "thumbnailMediaId" }],
        }),
      ),
    ),
  );

  it.effect("a member who may not change posts saves no set", () =>
    story(as(["post:read"]), Story.when(create()), Story.rejected(new MissingPermission({ permission: "post:update" }))),
  );
});

describe("changing and removing an account set", () => {
  it.effect("renamed, a set lets its former name go", () =>
    story(
      Story.given(set, kept),
      Story.given(name("social"), new NameTaken({ itemId: setId })),
      as(scheduler),
      Story.when(change({ name: "Fediverse", options: [] })),
      Story.then(
        set,
        new AccountSetChanged({ name: "Fediverse", accountIds: both, options: [], freedName: nameKeyOf(ws, "set", "Social") }),
      ),
      Story.then(name("fediverse"), new NameTaken({ itemId: setId })),
      Story.then(name("social"), new NameFreed({ itemId: setId })),
    ),
  );

  it.effect("another workspace's set is not found", () =>
    story(
      Story.given(set, kept),
      as(scheduler),
      Story.when(change({ workspaceId: otherWs })),
      Story.rejected(new AccountSetNotFound({ setId })),
    ),
  );

  it.effect("removed, a set lets its name go and no longer counts", () =>
    story(
      Story.given(set, kept),
      Story.given(name("social"), new NameTaken({ itemId: setId })),
      Story.given(saved, new Shelved({ kind: "set", itemId: setId })),
      as(scheduler),
      Story.when(new RemoveAccountSet({ setId })),
      Story.then(set, new AccountSetRemoved({ freedName: nameKeyOf(ws, "set", "Social") })),
      Story.then(name("social"), new NameFreed({ itemId: setId })),
      Story.then(saved, new Unshelved({ kind: "set", itemId: setId })),
      Story.when(new RemoveAccountSet({ setId })),
      Story.rejected(new AccountSetNotFound({ setId })),
    ),
  );
});

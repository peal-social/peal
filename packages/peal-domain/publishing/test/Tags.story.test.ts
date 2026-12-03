import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostNotFound } from "../src/Post/PostNotFound.rejection.ts";
import { Name, NameFreed, NameInUse, NameTaken } from "../src/Saved/Name.aggregate.ts";
import { nameKeyOf } from "../src/Saved/Name.id.ts";
import { LimitReached, Saved, Shelved, Unshelved } from "../src/Saved/Saved.aggregate.ts";
import { Shelf } from "../src/Saved/Shelf.view.ts";
import { ChangeTag, TagChanged } from "../src/Tag/ChangeTag.command.ts";
import { CreateTag, TagCreated } from "../src/Tag/CreateTag.command.ts";
import { PostTags } from "../src/Tag/PostTags.aggregate.ts";
import { RemoveTag, TagRemoved } from "../src/Tag/RemoveTag.command.ts";
import { Tag } from "../src/Tag/Tag.aggregate.ts";
import { TagId } from "../src/Tag/Tag.id.ts";
import { TagNotFound } from "../src/Tag/TagNotFound.rejection.ts";
import { PostTagged, TagPost, TooManyTags } from "../src/Tag/TagPost.command.ts";
import { as, created, otherWs, post, postId, scheduler, story, ws } from "./fixtures.ts";

// Synthetic ids and text only.

const tagId = TagId.make("tag-1");
const tag = Tag.ref(tagId);
const saved = Saved.ref(ws);
const name = (text: string) => Name.ref(nameKeyOf(ws, "tag", text));
const labels = PostTags.ref(postId);
const launch = TagCreated.make({ workspaceId: ws, name: "Launch", colour: "blue" });

const create = (over: Partial<{ name: string }> = {}) =>
  CreateTag.make({ tagId, workspaceId: ws, name: over.name ?? "Launch", colour: "blue" });
const tagPost = (tagIds: ReadonlyArray<TagId>, workspaceId = ws) =>
  TagPost.make({ postId, workspaceId, tagIds });

describe("saving a tag", () => {
  it.effect("a tag takes its name and counts against the workspace's 100", () =>
    story(
      as(scheduler),
      Story.when(create()),
      Story.then(tag, launch),
      Story.then(name("launch"), NameTaken.make({ itemId: tagId })),
      Story.then(saved, Shelved.make({ kind: "tag", itemId: tagId })),
      Story.replied({ name: "Launch" }),
      // The workspace's shelf lists it, as the public API's list reads it.
      Story.view(Shelf, saved, (v) => v.tag.includes(tagId)),
    ),
  );

  it.effect("a name another tag has, whatever its case, is refused", () =>
    story(
      Story.given(name("launch"), NameTaken.make({ itemId: "tag-0" })),
      as(scheduler),
      Story.when(create({ name: "LAUNCH" })),
      Story.rejected(NameInUse.make({ name: "LAUNCH" })),
      Story.then(tag),
    ),
  );

  it.effect("a workspace keeps 100 tags", () =>
    story(
      Story.given(
        saved,
        ...Array.from({ length: 100 }, (_, n) =>
          Shelved.make({ kind: "tag", itemId: `tag-old-${n}` }),
        ),
      ),
      as(scheduler),
      Story.when(create()),
      Story.rejected(LimitReached.make({ kind: "tag", maximum: 100 })),
    ),
  );

  it.effect("a member who may not change posts saves no tag", () =>
    story(
      as(["post:read"]),
      Story.when(create()),
      Story.rejected(MissingPermission.make({ permission: "post:update" })),
    ),
  );

  it.effect("renamed, a tag lets its former name go", () =>
    story(
      Story.given(tag, launch),
      Story.given(name("launch"), NameTaken.make({ itemId: tagId })),
      as(scheduler),
      Story.when(
        ChangeTag.make({ tagId, workspaceId: ws, name: "Spring launch", colour: "green" }),
      ),
      Story.then(
        tag,
        TagChanged.make({
          name: "Spring launch",
          colour: "green",
          freedName: nameKeyOf(ws, "tag", "Launch"),
        }),
      ),
      Story.then(name("spring launch"), NameTaken.make({ itemId: tagId })),
      Story.then(name("launch"), NameFreed.make({ itemId: tagId })),
      Story.replied({ name: "Spring launch" }),
    ),
  );

  it.effect("another workspace's tag is not found", () =>
    story(
      Story.given(tag, launch),
      as(scheduler),
      Story.when(ChangeTag.make({ tagId, workspaceId: otherWs, name: "Mine", colour: "red" })),
      Story.rejected(TagNotFound.make({ tagId })),
    ),
  );

  it.effect("removed, a tag lets its name go and no longer counts", () =>
    story(
      Story.given(tag, launch),
      Story.given(name("launch"), NameTaken.make({ itemId: tagId })),
      Story.given(saved, Shelved.make({ kind: "tag", itemId: tagId })),
      as(scheduler),
      Story.when(RemoveTag.make({ tagId })),
      Story.then(tag, TagRemoved.make({ freedName: nameKeyOf(ws, "tag", "Launch") })),
      Story.then(name("launch"), NameFreed.make({ itemId: tagId })),
      Story.then(saved, Unshelved.make({ kind: "tag", itemId: tagId })),
      Story.view(Shelf, saved, (v) => !v.tag.includes(tagId)),
      Story.when(RemoveTag.make({ tagId })),
      Story.rejected(TagNotFound.make({ tagId })),
    ),
  );
});

describe("tagging a post", () => {
  it.effect("a post takes its tags apart from itself: the post records nothing", () =>
    story(
      Story.given(post, created()),
      Story.given(tag, launch),
      as(scheduler),
      Story.when(tagPost([tagId])),
      Story.then(labels, PostTagged.make({ workspaceId: ws, tagIds: [tagId] })),
      Story.then(post),
      Story.replied({ tagIds: [tagId] }),
      Story.when(tagPost([])),
      Story.then(labels, PostTagged.make({ workspaceId: ws, tagIds: [] })),
    ),
  );

  it.effect("a tag removed, or never saved, is refused", () =>
    story(
      Story.given(post, created()),
      Story.given(tag, launch, TagRemoved.make({ freedName: nameKeyOf(ws, "tag", "Launch") })),
      as(scheduler),
      Story.when(tagPost([tagId])),
      Story.rejected(TagNotFound.make({ tagId })),
      Story.when(tagPost([TagId.make("tag-never")])),
      Story.rejected(TagNotFound.make({ tagId: TagId.make("tag-never") })),
    ),
  );

  it.effect("another workspace's tag is refused", () =>
    story(
      Story.given(post, created()),
      Story.given(tag, TagCreated.make({ workspaceId: otherWs, name: "Theirs", colour: "red" })),
      as(scheduler),
      Story.when(tagPost([tagId])),
      Story.rejected(TagNotFound.make({ tagId })),
    ),
  );

  it.effect("another workspace's post, or none, is not found", () =>
    story(
      Story.given(tag, launch),
      as(scheduler),
      Story.when(tagPost([tagId])),
      Story.rejected(PostNotFound.make({ postId })),
    ),
  );

  it.effect("a post has 10 tags at most, each once", () =>
    story(
      Story.given(post, created()),
      Story.given(tag, launch),
      as(scheduler),
      Story.when(tagPost(Array.from({ length: 11 }, (_, n) => TagId.make(`tag-${n}`)))),
      Story.rejected(TooManyTags.make({ maximum: 10 })),
      Story.when(tagPost([tagId, tagId])),
      Story.rejected(TooManyTags.make({ maximum: 10 })),
    ),
  );

  it.effect("a member who may only read posts tags none", () =>
    story(
      Story.given(post, created()),
      Story.given(tag, launch),
      as(["post:read"]),
      Story.when(tagPost([tagId])),
      Story.rejected(MissingPermission.make({ permission: "post:update" })),
    ),
  );
});

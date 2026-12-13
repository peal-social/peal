import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { AssetNotFound } from "../src/Asset/AssetNotFound.rejection.ts";
import { Details } from "../src/Asset/Details.view.ts";
import { List } from "../src/Asset/List.query.ts";
import { AiGeneratedMarked, MarkAiGenerated } from "../src/Asset/MarkAiGenerated.command.ts";
import {
  a1,
  a2,
  allowing,
  as,
  asset1,
  asset2,
  at,
  create,
  created,
  mebibyte,
  otherWs,
  readyImage,
  roomTaken,
  storage,
  story,
  windowEnd,
  ws,
} from "./fixtures.ts";

const mark = (aiGenerated: boolean, workspaceId = ws) =>
  MarkAiGenerated.make({ assetId: a1, workspaceId, aiGenerated });
const single = { plan: { _tag: "Single" as const }, windowEndsAt: DateTime.makeUnsafe(windowEnd) };

describe("made by AI", () => {
  it.effect(
    "a file declared as made by AI says so in its details and on the list; one declared without, does not",
    () =>
      story(
        Story.clock(at),
        as(),
        allowing(10 * mebibyte),
        Story.when(create({ aiGenerated: true })),
        Story.then(asset1, created({ aiGenerated: true })),
        Story.then(storage, roomTaken(1000)),
        Story.replied(single),
        Story.when(create({ assetId: a2 })),
        Story.then(asset2, created({ assetId: a2 })),
        Story.then(storage, roomTaken(1000, 2000, a2)),
        Story.replied(single),
        Story.view(Details, asset1, { aiGenerated: true }),
        Story.view(Details, asset2, { aiGenerated: false }),
        Story.query(List, {}, (page) => {
          assert.deepStrictEqual(
            page.entries
              .map((row) => [row.assetId, row.aiGenerated])
              .toSorted(([a], [b]) => {
                const left = String(a);
                const right = String(b);
                if (left < right) return -1;
                if (left > right) return 1;
                return 0;
              }),
            [
              [a1, true],
              [a2, false],
            ],
          );
        }),
      ),
  );

  it.effect(
    "a member marks a file as made by AI and back, at any status; saying it again records nothing",
    () =>
      story(
        Story.clock(at),
        ...readyImage(),
        as(),
        Story.when(mark(true)),
        Story.then(asset1, AiGeneratedMarked.make({ aiGenerated: true })),
        Story.replied({ aiGenerated: true }),
        Story.view(Details, asset1, { aiGenerated: true }),
        Story.when(mark(true)),
        Story.then(asset1),
        Story.replied({ aiGenerated: true }),
        Story.when(mark(false)),
        Story.then(asset1, AiGeneratedMarked.make({ aiGenerated: false })),
        Story.replied({ aiGenerated: false }),
        Story.view(Details, asset1, { aiGenerated: false }),
      ),
  );

  it.effect("the list follows a mark", () =>
    story(
      Story.clock(at),
      as(),
      allowing(10 * mebibyte),
      Story.when(create()),
      Story.then(asset1, created()),
      Story.then(storage, roomTaken(1000)),
      Story.replied(single),
      Story.when(mark(true)),
      Story.then(asset1, AiGeneratedMarked.make({ aiGenerated: true })),
      Story.query(List, {}, (page) =>
        assert.deepStrictEqual(
          page.entries.map((row) => row.aiGenerated),
          [true],
        ),
      ),
    ),
  );

  it.effect("marking needs media:upload, and a file of the workspace", () =>
    story(
      Story.given(asset1, created()),
      as(ws, ["media:read"]),
      Story.when(mark(true)),
      Story.rejected(MissingPermission.make({ permission: "media:upload" })),
      as(otherWs),
      Story.when(mark(true, otherWs)),
      Story.rejected(AssetNotFound.make({ assetId: a1 })),
    ),
  );
});

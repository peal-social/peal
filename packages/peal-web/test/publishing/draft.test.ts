import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import {
  addPart,
  contentOf,
  countsOf,
  destinationsOf,
  draftOf,
  emptyDraft,
  nowIn,
  ownTextOf,
  postableAccounts,
  problemsOf,
  readyFiles,
  removePart,
  toggleAccount,
  toggleMedia,
  whenOf,
  withOwnText,
  withTargets,
  withText,
} from "#publishing/draft.ts";

const ids = () => {
  let next = 0;

  return () => {
    next += 1;

    return `target-${String(next)}`;
  };
};

const accounts = [
  { id: "bsky", login: null, platform: "bluesky", status: "active" },
  { id: "x", login: null, platform: "x", status: "active" },
  { id: "off", login: null, platform: "mastodon", status: "disabled" },
  { id: "site", login: null, platform: "wordpress", status: "active" },
] as const;

const known = postableAccounts(accounts);

const facts = { files: [], socialAccounts: known };

describe("the composer's draft", () => {
  it("offers only active accounts on platforms that take posts", () => {
    expect(known.map(({ socialAccountId }) => socialAccountId)).toStrictEqual([
      "bsky",
      "x",
    ]);
  });

  it("gives each chosen account a target once, kept as the post's", () => {
    const draft = withTargets(
      toggleAccount(toggleAccount(emptyDraft, "bsky"), "x"),
      ids()
    );

    expect(destinationsOf(draft, ids())).toStrictEqual([
      { socialAccountId: "bsky", targetId: "target-1" },
      { socialAccountId: "x", targetId: "target-2" },
    ]);
  });

  it("keeps a post's targets and their options, and leaves out one taken off", () => {
    const draft = draftOf({
      content: { parts: [{ delaySeconds: 0, media: [], text: "Hello" }] },
      targets: [
        {
          options: { platform: "bluesky" },
          socialAccountId: SocialAccountId.make("bsky"),
          status: { _tag: "Pending" },
          targetId: PostTargetId.make("kept"),
        },
        {
          socialAccountId: SocialAccountId.make("x"),
          status: { _tag: "Cancelled", dropped: true },
          targetId: PostTargetId.make("dropped"),
        },
      ],
    });

    expect(draft.accounts).toStrictEqual(["bsky"]);
    expect(destinationsOf(draft, ids())).toStrictEqual([
      {
        options: { platform: "bluesky" },
        socialAccountId: "bsky",
        targetId: "kept",
      },
    ]);
  });

  it("gives an account its own text, and takes it away with the account", () => {
    const chosen = toggleAccount(withText(emptyDraft, 0, "For all"), "x");
    const own = withOwnText(chosen, 0, "x", "Only on X");
    const [part] = own.parts;

    expect(part === undefined ? undefined : ownTextOf(part, "x")).toBe(
      "Only on X"
    );

    const [left] = toggleAccount(own, "x").parts;

    expect(left?.overrides).toBeUndefined();
    expect(contentOf(toggleAccount(own, "x")).parts[0]?.text).toBe("For all");
  });

  it("adds and removes parts after the first, never the first", () => {
    const two = addPart(emptyDraft);

    expect(two.parts).toHaveLength(2);
    expect(removePart(two, 1).parts).toHaveLength(1);
    expect(removePart(two, 0).parts).toHaveLength(2);
  });

  it("attaches a file to a part and takes it off again", () => {
    const shown = toggleMedia(emptyDraft, 0, "asset-1");

    expect(shown.parts[0]?.media).toStrictEqual(["asset-1"]);
    expect(toggleMedia(shown, 0, "asset-1").parts[0]?.media).toStrictEqual([]);
  });

  it("counts each part as each platform does", () => {
    const draft = withTargets(
      toggleAccount(
        toggleAccount(withText(emptyDraft, 0, "a".repeat(290)), "bsky"),
        "x"
      ),
      ids()
    );

    expect(
      countsOf(draft, known).map(({ account, maximum, over, unit }) => ({
        account,
        maximum,
        over,
        unit,
      }))
    ).toStrictEqual([
      { account: "bsky", maximum: 300, over: false, unit: "graphemes" },
      { account: "x", maximum: 280, over: true, unit: "weighted" },
    ]);
  });

  it("says what each platform would refuse, as scheduling checks it", () => {
    const empty = withTargets(toggleAccount(emptyDraft, "bsky"), ids());

    expect(
      problemsOf(empty, facts, ids()).map(({ _tag }) => _tag)
    ).toStrictEqual(["empty"]);
    expect(problemsOf(withText(empty, 0, "Hello"), facts, ids())).toStrictEqual(
      []
    );
    expect(problemsOf(emptyDraft, facts, ids())).toStrictEqual([]);
  });

  it("keeps only ready files of a type Peal sends", () => {
    expect(
      readyFiles([
        {
          byteSize: 10,
          contentType: "image/png",
          durationMs: null,
          height: 10,
          id: "ready",
          ready: true,
          width: 10,
        },
        {
          byteSize: 10,
          contentType: "image/png",
          durationMs: null,
          height: null,
          id: "uploading",
          ready: false,
          width: null,
        },
      ]).map(({ assetId }) => assetId)
    ).toStrictEqual(["ready"]);
  });

  it("asks for a time on a zone's wall clock, or none for one that is not", () => {
    expect(
      whenOf({
        date: { day: 2, month: 3, year: 2027 },
        time: "09:30",
        timeZone: "Europe/Paris",
      })
    ).toStrictEqual(
      Option.some({
        _tag: "WallClock",
        date: { day: 2, month: 3, year: 2027 },
        time: { hour: 9, minute: 30 },
        timeZone: "Europe/Paris",
      })
    );
    expect(
      Option.isNone(
        whenOf({
          date: { day: 2, month: 3, year: 2027 },
          time: "25:00",
          timeZone: "Europe/Paris",
        })
      )
    ).toBeTruthy();
    expect(Option.isNone(nowIn("Not/AZone"))).toBeTruthy();
  });
});

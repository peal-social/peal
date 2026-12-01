import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { member, staff, system } from "peal-domain-shared/Actor";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { RecordClick, LinkClicked } from "../src/Clicks/RecordClick.command.ts";
import { InvalidClickRange } from "../src/Clicks/InvalidClickRange.rejection.ts";
import { ClickDay } from "../src/Clicks/ClickDay.aggregate.ts";
import { clickDayId } from "../src/Clicks/ClickDay.id.ts";
import { cursorOf, MemoryLinkIndex } from "../src/Clicks/LinkIndex.ts";
import { Clicks } from "../src/Clicks/Clicks.view.ts";
import { InvalidCursor, List } from "../src/Clicks/List.query.ts";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { DisableLink, LinkDisabled } from "../src/Link/DisableLink.command.ts";
import { Oversight } from "../src/Link/Oversight.view.ts";
import { EnableLink, LinkEnabled } from "../src/Link/EnableLink.command.ts";
import { CodeTaken } from "../src/Link/CreateLink.command.ts";
import { PartLinks } from "../src/Link/PartLinks.aggregate.ts";
import { partLinksId } from "../src/Link/PartLinks.id.ts";
import { Redirect } from "../src/Link/Redirect.view.ts";
import { Link } from "../src/Link/Link.aggregate.ts";
import { LinkNotFound } from "../src/Link/LinkNotFound.rejection.ts";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { ShortLinks, ShortLinksHandlers } from "../src/ShortLinks.model.ts";
import { ChooseDefault, DefaultChosen } from "../src/Settings/ChooseDefault.command.ts";
import { Default } from "../src/Settings/Default.view.ts";
import { Setting } from "../src/Settings/Setting.view.ts";
import { Settings } from "../src/Settings/Settings.aggregate.ts";
import {
  claimed,
  code1,
  code2,
  code3,
  destination,
  create,
  created,
  otherWs,
  part0,
  target,
  ws,
} from "./fixtures.ts";

const story = Story.make(ShortLinks, { layer: ShortLinksHandlers.pipe(Layer.provide(MemoryLinkIndex)) });

/**
 * The story's clock stamps commands only: a query handler's `DateTime.now`
 * reads Effect's Clock, which `it.effect` starts at 1970. Set both.
 */
const onDay =
  (time: string) =>
  <A, E, R>(run: Effect.Effect<A, E, R>) =>
    TestClock.setTime(Date.parse(time)).pipe(Effect.andThen(run));

const link1 = Link.ref(code1);
const link2 = Link.ref(code2);
const part = PartLinks.ref(part0);
const at = "2026-11-20T10:00:00Z";
const day = CalendarDay.make("2026-11-20");

const as = (actor: Parameters<typeof member>[0] | ReturnType<typeof staff>, permissions: ReadonlyArray<string> = []) =>
  Story.provide(CurrentActor, typeof actor === "string" ? member(actor, permissions) : actor);

describe("issuing", () => {
  it.effect("a new destination gets the code drawn, on the link and its part together", () =>
    story(
      Story.clock(at),
      Story.when(create(code1)),
      Story.then(link1, created()),
      Story.then(part, claimed(code1)),
      Story.replied({ codes: { [destination]: code1 } }),
      Story.view(Redirect, link1, { _tag: "Active", destination, workspaceId: ws }),
    ),
  );

  it.effect("the same destination again keeps its code and records nothing", () =>
    story(
      Story.given(link1, created()),
      Story.given(part, claimed(code1)),
      Story.when(create(code2)),
      Story.then(link2),
      Story.then(part),
      Story.replied({ codes: { [destination]: code1 } }),
    ),
  );

  it.effect("a code another link holds is refused, and nothing is recorded", () =>
    story(
      Story.given(link1, created()),
      Story.given(part, claimed(code1)),
      Story.when(create(code1, { part: 1 })),
      Story.rejected(new CodeTaken({ code: code1 })),
      Story.then(link1),
      Story.then(PartLinks.ref(partLinksId(target, 1))),
    ),
  );
});

describe("turning a link off and on", () => {
  it.effect("staff turn it off, then on again; asking twice records nothing", () =>
    story(
      Story.given(link1, created()),
      as(staff("staff-7")),
      Story.clock(at),
      Story.when(new DisableLink({ code: code1, reason: "Reported as phishing" })),
      Story.then(link1, new LinkDisabled({ by: "staff-7", reason: "Reported as phishing" })),
      Story.replied({ disabled: true, disabledAt: DateTime.makeUnsafe(at) }),
      Story.view(Redirect, link1, { _tag: "Disabled" }),
      // Staff read who turned it off, why and when.
      Story.view(Oversight, link1, (v) => {
        assert.strictEqual(v._tag, "Known");
        if (v._tag !== "Known") return;
        assert.strictEqual(v.lastSwitch?.reason, "Reported as phishing");
        assert.strictEqual(v.lastSwitch?.disabled, true);
        assert.strictEqual(v.lastSwitch?.by, "staff-7");
      }),
      Story.clock("2026-11-20T11:00:00Z"),
      Story.when(new DisableLink({ code: code1, reason: "Reported as phishing" })),
      Story.then(link1),
      // Off since the first time.
      Story.replied({ disabled: true, disabledAt: DateTime.makeUnsafe(at) }),
      Story.when(new EnableLink({ code: code1, reason: "Report withdrawn" })),
      Story.then(link1, new LinkEnabled({ by: "staff-7", reason: "Report withdrawn" })),
      Story.replied({ disabled: false, disabledAt: null }),
      Story.view(Redirect, link1, { _tag: "Active" }),
      Story.view(Oversight, link1, (v) => {
        assert.strictEqual(v._tag === "Known" ? v.disabledAt : "unknown", null);
        assert.strictEqual(v._tag === "Known" ? v.lastSwitch?.reason : undefined, "Report withdrawn");
      }),
      Story.when(new EnableLink({ code: code1, reason: "Report withdrawn" })),
      Story.then(link1),
      Story.replied({ disabled: false, disabledAt: null }),
    ),
  );

  it.effect("a member, even an admin, is refused", () =>
    story(
      Story.given(link1, created()),
      as(ws, ["organization:update", "analytics:read"]),
      Story.when(new DisableLink({ code: code1, reason: "Reported as phishing" })),
      Story.rejected(new StaffOnly()),
      Story.provide(CurrentActor, system("publishing")),
      Story.when(new EnableLink({ code: code1, reason: "Report withdrawn" })),
      Story.rejected(new StaffOnly()),
    ),
  );

  it.effect("a code no link was created under is not found", () =>
    story(
      as(staff("staff-7")),
      Story.when(new DisableLink({ code: code2, reason: "Reported as phishing" })),
      Story.rejected(new LinkNotFound({ code: code2 })),
    ),
  );
});

describe("the workspace's default", () => {
  const settings = Settings.ref(ws);

  it.effect("an admin chooses it; choosing it again records nothing", () =>
    story(
      as(ws, ["organization:update"]),
      Story.when(new ChooseDefault({ workspaceId: ws, byDefault: true })),
      Story.then(settings, new DefaultChosen({ byDefault: true })),
      Story.replied({ byDefault: true }),
      Story.view(Default, settings, { byDefault: true }),
      Story.view(Setting, settings, { byDefault: true }),
      Story.when(new ChooseDefault({ workspaceId: ws, byDefault: true })),
      Story.then(settings),
      Story.replied({ byDefault: true }),
      Story.when(new ChooseDefault({ workspaceId: ws, byDefault: false })),
      Story.then(settings, new DefaultChosen({ byDefault: false })),
      Story.replied({ byDefault: false }),
    ),
  );

  it.effect("a member without organization:update is refused", () =>
    story(
      as(ws, ["post:read"]),
      Story.when(new ChooseDefault({ workspaceId: ws, byDefault: true })),
      Story.rejected(new MissingPermission({ permission: "organization:update" })),
    ),
  );

  it.effect("an admin of another workspace is refused", () =>
    story(
      as(otherWs, ["organization:update"]),
      Story.when(new ChooseDefault({ workspaceId: ws, byDefault: true })),
      Story.rejected(new MissingPermission({ permission: "organization:update" })),
      Story.then(settings),
    ),
  );
});

describe("clicks", () => {
  const today = ClickDay.ref(clickDayId(code1, day));

  it.effect("each counted visit adds to its day, and reaches the link's view and the report", () =>
    onDay(at)(story(
      Story.clock(at),
      Story.when(create(code1)),
      Story.then(link1, created()),
      Story.then(part, claimed(code1)),
      Story.when(new RecordClick({ code: code1, day })),
      Story.then(today, new LinkClicked({ dayClicks: 1 })),
      Story.when(new RecordClick({ code: code1, day })),
      Story.then(today, new LinkClicked({ dayClicks: 2 })),
      Story.when(new RecordClick({ code: code1, day: CalendarDay.make("2026-08-21") })),
      Story.then(ClickDay.ref(clickDayId(code1, CalendarDay.make("2026-08-21"))), new LinkClicked({ dayClicks: 1 })),
      Story.view(Clicks, link1, {
        workspaceId: ws,
        destination,
        days: { "2026-11-20": 2, "2026-08-21": 1 },
      }),
      as(ws, ["analytics:read"]),
      // The 30 days that end today hold the two clicks of today, not August's.
      Story.query(List, {}, [{ code: code1, clicks: 2, destination }]),
      Story.query(List, { from: CalendarDay.make("2026-08-21"), to: day }, [{ code: code1, clicks: 3 }]),
    )),
  );
});

describe("the report", () => {
  const createAt = (time: string, code: typeof code1, postId: string) => [
    Story.clock(time),
    Story.when(create(code, { postId: PostId.make(postId), destination: `${destination}/${code}` })),
    Story.then(Link.ref(code), created({ postId: PostId.make(postId), destination: `${destination}/${code}` })),
    Story.then(part, claimed(code, `${destination}/${code}`)),
  ] as const;

  const threeLinks = [
    ...createAt("2026-11-18T10:00:00Z", code1, "post-1"),
    ...createAt("2026-11-19T10:00:00Z", code2, "post-2"),
    ...createAt("2026-11-20T10:00:00Z", code3, "post-2"),
  ] as const;

  it.effect("a member with analytics:read pages through their links, newest first", () =>
    story(
      ...threeLinks,
      as(ws, ["analytics:read"]),
      Story.query(List, {}, [{ code: code3 }, { code: code2 }, { code: code1 }]),
      Story.query(List, { postId: PostId.make("post-2") }, [{ code: code3 }, { code: code2 }]),
      Story.query(
        List,
        {},
        (page) => {
          assert.deepStrictEqual(page.entries.map((row) => row.code), [code3, code2]);
          assert.isNotNull(page.cursor);
        },
        { take: 2 },
      ),
      Story.query(List, {}, [{ code: code1 }], {
        take: 2,
        after: cursorOf({ ...created(), code: code2, createdAt: DateTime.makeUnsafe("2026-11-19T10:00:00Z"), disabled: false }),
      }),
    ),
  );

  it.effect("another workspace's member sees none of them; a member without analytics:read is refused", () =>
    story(
      ...threeLinks,
      as(otherWs, ["analytics:read"]),
      Story.query(List, {}, []),
      as(ws, ["post:read"]),
      Story.query(List, {}),
      Story.rejected(new MissingPermission({ permission: "analytics:read" })),
      as(staff("staff-7")),
      Story.query(List, {}),
      Story.rejected(new MissingPermission({ permission: "analytics:read" })),
    ),
  );

  it.effect("a range that ends before it starts, or spans more than 92 days, is refused", () =>
    story(
      Story.clock(at),
      as(ws, ["analytics:read"]),
      Story.query(List, { from: day, to: CalendarDay.make("2026-11-19") }),
      Story.rejected(new InvalidClickRange({ maxDays: 92 })),
      Story.query(List, { from: CalendarDay.make("2026-01-01"), to: day }),
      Story.rejected(new InvalidClickRange({ maxDays: 92 })),
      Story.query(List, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(new InvalidCursor()),
    ),
  );
});

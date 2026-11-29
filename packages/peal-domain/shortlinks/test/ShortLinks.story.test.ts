import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { member, staff, system } from "peal-domain-shared/Actor";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { CountVisit, VisitCounted } from "../src/Clicks/CountVisit.command.ts";
import { InvalidClickRange } from "../src/Clicks/InvalidClickRange.rejection.ts";
import { LinkDay } from "../src/Clicks/LinkDay.aggregate.ts";
import { linkDayId } from "../src/Clicks/LinkDay.id.ts";
import { cursorOf, MemoryLinkIndex } from "../src/Clicks/LinkIndex.ts";
import { ShortLinkClicks } from "../src/Clicks/ShortLinkClicks.view.ts";
import { InvalidCursor, ShortLinkReport } from "../src/Clicks/ShortLinkReport.query.ts";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { DisableShortLink, ShortLinkDisabled } from "../src/ShortLink/DisableShortLink.command.ts";
import { EnableShortLink, ShortLinkEnabled } from "../src/ShortLink/EnableShortLink.command.ts";
import { CodeTaken } from "../src/ShortLink/IssueShortLink.command.ts";
import { PartLinks } from "../src/ShortLink/PartLinks.aggregate.ts";
import { partLinksId } from "../src/ShortLink/PartLinks.id.ts";
import { Redirect } from "../src/ShortLink/Redirect.view.ts";
import { ShortLink } from "../src/ShortLink/ShortLink.aggregate.ts";
import { ShortLinkNotFound } from "../src/ShortLink/ShortLinkNotFound.rejection.ts";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { ShortLinks, ShortLinksHandlers } from "../src/ShortLinks.model.ts";
import { ChooseShortLinkDefault, ShortLinkDefaultChosen } from "../src/Workspace/ChooseShortLinkDefault.command.ts";
import { ShortLinkDefault } from "../src/Workspace/ShortLinkDefault.view.ts";
import { WorkspaceShortLinks } from "../src/Workspace/WorkspaceShortLinks.aggregate.ts";
import {
  claimed,
  code1,
  code2,
  code3,
  destination,
  issue,
  issued,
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

const link1 = ShortLink.ref(code1);
const link2 = ShortLink.ref(code2);
const part = PartLinks.ref(part0);
const at = "2026-11-20T10:00:00Z";
const day = CalendarDay.make("2026-11-20");

const as = (actor: Parameters<typeof member>[0] | ReturnType<typeof staff>, permissions: ReadonlyArray<string> = []) =>
  Story.provide(CurrentActor, typeof actor === "string" ? member(actor, permissions) : actor);

describe("issuing", () => {
  it.effect("a new destination gets the code drawn, on the link and its part together", () =>
    story(
      Story.clock(at),
      Story.when(issue(code1)),
      Story.then(link1, issued()),
      Story.then(part, claimed(code1)),
      Story.replied({ codes: { [destination]: code1 } }),
      Story.view(Redirect, link1, { _tag: "Active", destination, workspaceId: ws }),
    ),
  );

  it.effect("the same destination again keeps its code and records nothing", () =>
    story(
      Story.given(link1, issued()),
      Story.given(part, claimed(code1)),
      Story.when(issue(code2)),
      Story.then(link2),
      Story.then(part),
      Story.replied({ codes: { [destination]: code1 } }),
    ),
  );

  it.effect("a code another link holds is refused, and nothing is recorded", () =>
    story(
      Story.given(link1, issued()),
      Story.given(part, claimed(code1)),
      Story.when(issue(code1, { part: 1 })),
      Story.rejected(new CodeTaken({ code: code1 })),
      Story.then(link1),
      Story.then(PartLinks.ref(partLinksId(target, 1))),
    ),
  );
});

describe("turning a link off and on", () => {
  it.effect("staff turn it off, then on again; asking twice records nothing", () =>
    story(
      Story.given(link1, issued()),
      as(staff("staff-7")),
      Story.clock(at),
      Story.when(new DisableShortLink({ code: code1 })),
      Story.then(link1, new ShortLinkDisabled({ by: "staff-7" })),
      Story.replied({ disabled: true, disabledAt: DateTime.makeUnsafe(at) }),
      Story.view(Redirect, link1, { _tag: "Disabled" }),
      Story.clock("2026-11-20T11:00:00Z"),
      Story.when(new DisableShortLink({ code: code1 })),
      Story.then(link1),
      // Off since the first time.
      Story.replied({ disabled: true, disabledAt: DateTime.makeUnsafe(at) }),
      Story.when(new EnableShortLink({ code: code1 })),
      Story.then(link1, new ShortLinkEnabled({ by: "staff-7" })),
      Story.replied({ disabled: false, disabledAt: null }),
      Story.view(Redirect, link1, { _tag: "Active" }),
      Story.when(new EnableShortLink({ code: code1 })),
      Story.then(link1),
      Story.replied({ disabled: false, disabledAt: null }),
    ),
  );

  it.effect("a member, even an admin, is refused", () =>
    story(
      Story.given(link1, issued()),
      as(ws, ["organization:update", "analytics:read"]),
      Story.when(new DisableShortLink({ code: code1 })),
      Story.rejected(new StaffOnly()),
      Story.provide(CurrentActor, system("publishing")),
      Story.when(new EnableShortLink({ code: code1 })),
      Story.rejected(new StaffOnly()),
    ),
  );

  it.effect("a code no link was issued under is not found", () =>
    story(
      as(staff("staff-7")),
      Story.when(new DisableShortLink({ code: code2 })),
      Story.rejected(new ShortLinkNotFound({ code: code2 })),
    ),
  );
});

describe("the workspace's default", () => {
  const settings = WorkspaceShortLinks.ref(ws);

  it.effect("an admin chooses it; choosing it again records nothing", () =>
    story(
      as(ws, ["organization:update"]),
      Story.when(new ChooseShortLinkDefault({ workspaceId: ws, byDefault: true })),
      Story.then(settings, new ShortLinkDefaultChosen({ byDefault: true })),
      Story.replied({ byDefault: true }),
      Story.view(ShortLinkDefault, settings, { byDefault: true }),
      Story.when(new ChooseShortLinkDefault({ workspaceId: ws, byDefault: true })),
      Story.then(settings),
      Story.replied({ byDefault: true }),
      Story.when(new ChooseShortLinkDefault({ workspaceId: ws, byDefault: false })),
      Story.then(settings, new ShortLinkDefaultChosen({ byDefault: false })),
      Story.replied({ byDefault: false }),
    ),
  );

  it.effect("a member without organization:update is refused", () =>
    story(
      as(ws, ["post:read"]),
      Story.when(new ChooseShortLinkDefault({ workspaceId: ws, byDefault: true })),
      Story.rejected(new MissingPermission({ permission: "organization:update" })),
    ),
  );

  it.effect("an admin of another workspace is refused", () =>
    story(
      as(otherWs, ["organization:update"]),
      Story.when(new ChooseShortLinkDefault({ workspaceId: ws, byDefault: true })),
      Story.rejected(new MissingPermission({ permission: "organization:update" })),
      Story.then(settings),
    ),
  );
});

describe("clicks", () => {
  const today = LinkDay.ref(linkDayId(code1, day));

  it.effect("each counted visit adds to its day, and reaches the link's view and the report", () =>
    onDay(at)(story(
      Story.clock(at),
      Story.when(issue(code1)),
      Story.then(link1, issued()),
      Story.then(part, claimed(code1)),
      Story.when(new CountVisit({ code: code1, day })),
      Story.then(today, new VisitCounted({ clicksAfter: 1 })),
      Story.when(new CountVisit({ code: code1, day })),
      Story.then(today, new VisitCounted({ clicksAfter: 2 })),
      Story.when(new CountVisit({ code: code1, day: CalendarDay.make("2026-08-21") })),
      Story.then(LinkDay.ref(linkDayId(code1, CalendarDay.make("2026-08-21"))), new VisitCounted({ clicksAfter: 1 })),
      Story.view(ShortLinkClicks, link1, {
        workspaceId: ws,
        destination,
        days: { "2026-11-20": 2, "2026-08-21": 1 },
      }),
      as(ws, ["analytics:read"]),
      // The 30 days that end today hold the two clicks of today, not August's.
      Story.query(ShortLinkReport, {}, [{ code: code1, clicks: 2, destination }]),
      Story.query(ShortLinkReport, { from: CalendarDay.make("2026-08-21"), to: day }, [{ code: code1, clicks: 3 }]),
    )),
  );
});

describe("the report", () => {
  const issueAt = (time: string, code: typeof code1, postId: string) => [
    Story.clock(time),
    Story.when(issue(code, { postId: PostId.make(postId), destination: `${destination}/${code}` })),
    Story.then(ShortLink.ref(code), issued({ postId: PostId.make(postId), destination: `${destination}/${code}` })),
    Story.then(part, claimed(code, `${destination}/${code}`)),
  ] as const;

  const threeLinks = [
    ...issueAt("2026-11-18T10:00:00Z", code1, "post-1"),
    ...issueAt("2026-11-19T10:00:00Z", code2, "post-2"),
    ...issueAt("2026-11-20T10:00:00Z", code3, "post-2"),
  ] as const;

  it.effect("a member with analytics:read pages through their links, newest first", () =>
    story(
      ...threeLinks,
      as(ws, ["analytics:read"]),
      Story.query(ShortLinkReport, {}, [{ code: code3 }, { code: code2 }, { code: code1 }]),
      Story.query(ShortLinkReport, { postId: PostId.make("post-2") }, [{ code: code3 }, { code: code2 }]),
      Story.query(
        ShortLinkReport,
        {},
        (page) => {
          assert.deepStrictEqual(page.entries.map((row) => row.code), [code3, code2]);
          assert.isNotNull(page.cursor);
        },
        { take: 2 },
      ),
      Story.query(ShortLinkReport, {}, [{ code: code1 }], {
        take: 2,
        after: cursorOf({ ...issued(), code: code2, issuedAt: DateTime.makeUnsafe("2026-11-19T10:00:00Z"), disabled: false }),
      }),
    ),
  );

  it.effect("another workspace's member sees none of them; a member without analytics:read is refused", () =>
    story(
      ...threeLinks,
      as(otherWs, ["analytics:read"]),
      Story.query(ShortLinkReport, {}, []),
      as(ws, ["post:read"]),
      Story.query(ShortLinkReport, {}),
      Story.rejected(new MissingPermission({ permission: "analytics:read" })),
      as(staff("staff-7")),
      Story.query(ShortLinkReport, {}),
      Story.rejected(new MissingPermission({ permission: "analytics:read" })),
    ),
  );

  it.effect("a range that ends before it starts, or spans more than 92 days, is refused", () =>
    story(
      Story.clock(at),
      as(ws, ["analytics:read"]),
      Story.query(ShortLinkReport, { from: day, to: CalendarDay.make("2026-11-19") }),
      Story.rejected(new InvalidClickRange({ maxDays: 92 })),
      Story.query(ShortLinkReport, { from: CalendarDay.make("2026-01-01"), to: day }),
      Story.rejected(new InvalidClickRange({ maxDays: 92 })),
      Story.query(ShortLinkReport, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(new InvalidCursor()),
    ),
  );
});

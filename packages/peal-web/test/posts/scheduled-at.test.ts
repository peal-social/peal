import { assert, describe, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { createTranslator } from "#i18n/translator.ts";
import { queuedSlotFormat } from "#posts/queued-slot.ts";
import {
  awaitsApprovalOf,
  committedTitleOf,
  scheduleBoundsOf,
  scheduledAtOf,
  scheduledLabelOf,
  scheduledWhenOf,
  submittedWhenOf,
} from "#posts/scheduled-at.ts";

describe("scheduledAtOf", () => {
  it("reads what a datetime-local input writes as the model's numbers", () => {
    assert.deepStrictEqual(
      scheduledAtOf("2031-06-02T10:30"),
      Option.some({
        date: { day: 2, month: 6, year: 2031 },
        time: { hour: 10, minute: 30 },
      }),
    );
  });

  it("drops the seconds a browser may add and the spaces around the value", () => {
    assert.deepStrictEqual(
      scheduledAtOf(" 2031-06-02T10:30:45.120 "),
      Option.some({
        date: { day: 2, month: 6, year: 2031 },
        time: { hour: 10, minute: 30 },
      }),
    );
  });

  it("takes the edges of the day and of the calendar", () => {
    assert.isTrue(Option.isSome(scheduledAtOf("2031-12-31T23:59")));
    assert.isTrue(Option.isSome(scheduledAtOf("2031-01-01T00:00")));
    assert.isTrue(Option.isSome(scheduledAtOf("2032-02-29T12:00")));
  });

  it("refuses dates the calendar lacks", () => {
    assert.isTrue(Option.isNone(scheduledAtOf("2031-02-30T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-02-29T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-04-31T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-13-01T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-00-10T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-06-00T10:30")));
  });

  it("refuses times of day that are not ones", () => {
    assert.isTrue(Option.isNone(scheduledAtOf("2031-06-02T24:00")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-06-02T10:60")));
  });

  it("refuses anything that is not a date and a time", () => {
    for (const raw of [
      "",
      "2031-06-02",
      "10:30",
      "2031-6-2T10:30",
      "tomorrow at 10",
      "2031-06-02 10:30",
    ]) {
      assert.isTrue(Option.isNone(scheduledAtOf(raw)), raw);
    }
  });

  it("leaves a time the clocks skip to the model, which places it", () => {
    // 02:30 on 29 March 2026 does not exist in Paris; the server moves it.
    assert.isTrue(Option.isSome(scheduledAtOf("2026-03-29T02:30")));
  });
});

describe("scheduledWhenOf", () => {
  it("gives the wall clock on the named zone", () => {
    assert.deepStrictEqual(
      scheduledWhenOf("2031-06-02T10:30", "Europe/Paris"),
      Option.some({
        _tag: "WallClock",
        date: { day: 2, month: 6, year: 2031 },
        time: { hour: 10, minute: 30 },
        timeZone: TimeZone.make("Europe/Paris"),
      }),
    );
  });

  it("is none for a time it cannot read or a zone that is not one", () => {
    assert.isTrue(Option.isNone(scheduledWhenOf("2031-02-30T10:30", "Europe/Paris")));
    assert.isTrue(Option.isNone(scheduledWhenOf("2031-06-02T10:30", "Not/AZone")));
  });
});

describe("submittedWhenOf", () => {
  it("sends a schedule at its wall clock", () => {
    assert.deepStrictEqual(
      Option.map(
        submittedWhenOf("schedule", "2031-06-02T10:30", "Europe/Paris"),
        (when) => when._tag,
      ),
      Option.some("WallClock"),
    );
  });

  it("never turns a schedule it cannot read into publishing now", () => {
    for (const raw of ["", "2031-02-30T10:30", "2031-06-02T25:00", "soon"]) {
      assert.isTrue(Option.isNone(submittedWhenOf("schedule", raw, "Europe/Paris")), raw);
    }
  });

  it("publishes now on the person's zone, whatever the field holds", () => {
    assert.deepStrictEqual(
      submittedWhenOf("publishNow", "2031-02-30T10:30", "Europe/Paris"),
      Option.some({ _tag: "Now", timeZone: TimeZone.make("Europe/Paris") }),
    );
  });
});

// 10:30 in Tokyo (UTC+9, no daylight saving) on 2 June 2031 is 01:30 UTC.
const tokyoSlot = new Date(Date.UTC(2031, 5, 2, 1, 30));
const tokyoLabel = (locale: string) =>
  new Intl.DateTimeFormat(locale, queuedSlotFormat("Asia/Tokyo")).format(tokyoSlot);

describe("scheduledLabelOf", () => {
  it("writes the time on the clock of the zone it was scheduled in", () => {
    assert.deepStrictEqual(
      Option.flatMap(scheduledWhenOf("2031-06-02T10:30", "Asia/Tokyo"), (when) =>
        scheduledLabelOf(when, "en"),
      ),
      Option.some(tokyoLabel("en")),
    );
  });
});

describe("committedTitleOf", () => {
  const en = createTranslator("en");
  const fr = createTranslator("fr");
  const committed = {
    awaitsApproval: false,
    scheduledAt: "2031-06-02T10:30",
    timeZone: "Asia/Tokyo",
  } as const;

  it("says a draft is saved", () => {
    assert.strictEqual(
      committedTitleOf(en, { ...committed, action: "draft" }),
      en.t("Posts.Composer.saved"),
    );
  });

  it("says a schedule is scheduled, for its time on the zone it was chosen on", () => {
    assert.strictEqual(
      committedTitleOf(en, { ...committed, action: "schedule" }),
      en.t("Posts.Composer.scheduled", { at: tokyoLabel("en") }),
    );
    assert.strictEqual(
      committedTitleOf(fr, { ...committed, action: "schedule" }),
      fr.t("Posts.Composer.scheduled", { at: tokyoLabel("fr") }),
    );
  });

  it("says a post published now is going out", () => {
    assert.strictEqual(
      committedTitleOf(en, { ...committed, action: "publishNow" }),
      en.t("Posts.Composer.publishedNow"),
    );
  });

  it("says a post that waits for an approval was sent for one", () => {
    assert.strictEqual(
      committedTitleOf(en, { ...committed, action: "publishNow", awaitsApproval: true }),
      en.t("Posts.Composer.sentForApprovalNow"),
    );
    assert.strictEqual(
      committedTitleOf(en, { ...committed, action: "schedule", awaitsApproval: true }),
      en.t("Posts.Composer.sentForApproval", { at: tokyoLabel("en") }),
    );
  });
});

describe("awaitsApprovalOf", () => {
  it("reads a pending approval from the command's answer", () => {
    assert.isTrue(
      awaitsApprovalOf({ commits: [], reply: { revision: 1, status: "PendingApproval" } }),
    );
    assert.isFalse(awaitsApprovalOf({ commits: [], reply: { revision: 1, status: "Scheduled" } }));
    assert.isFalse(awaitsApprovalOf({ postId: "post_1" }));
  });
});

describe("scheduleBoundsOf", () => {
  it("offers times from the current minute on the zone's clock to the last a year writes", () => {
    assert.deepStrictEqual(
      scheduleBoundsOf(DateTime.makeUnsafe("2031-06-02T01:30:42Z"), "Asia/Tokyo"),
      { max: "9999-12-31T23:59", min: "2031-06-02T10:30" },
    );
  });

  it("leaves the start open for a zone that is not one", () => {
    assert.deepStrictEqual(scheduleBoundsOf(DateTime.makeUnsafe(0), "Not/AZone"), {
      max: "9999-12-31T23:59",
    });
  });
});

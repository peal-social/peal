import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Channel } from "#channels/accounts.ts";
import { QueueChoiceView } from "#components/posts/queue-choice.tsx";
import {
  QueueReshuffleView,
  waitingIn,
} from "#components/queues/queue-reshuffle-view.tsx";
import {
  QueueFieldsView,
  QueueItemView,
  UpcomingSlotsView,
} from "#components/queues/queue-views.tsx";
import { loadMessages } from "#i18n/messages.ts";
import type { Queue } from "#queues/slots.ts";

const render = async (locale: "en" | "fr", view: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {view}
    </NextIntlClientProvider>
  );

const missingFrom = (html: string, expected: readonly string[]) =>
  expected.filter((text) => !html.includes(text));

const noop = () => {
  // Nothing changes while rendering to markup.
};

const channel: Channel = {
  avatarUrl: null,
  displayName: null,
  handle: "@peal_a",
  id: "a",
  label: null,
  login: null,
  platform: "mastodon",
  status: "active",
};

const queue = (fields: Partial<Queue>): Queue => ({
  channelIds: ["a"],
  held: [],
  id: "q1",
  isDefault: true,
  name: "Weekdays",
  slots: [
    { day: "tuesday", time: "17:30" },
    { day: "monday", time: "09:00" },
  ],
  timeZone: "Europe/Paris",
  ...fields,
});

const at = (iso: string) => DateTime.makeUnsafe(iso);

describe(QueueReshuffleView, () => {
  it("says how many posts wait, then how many the move moved", async () => {
    const offered = await render(
      "en",
      <QueueReshuffleView
        action={<button type="button">Move</button>}
        count={3}
        state={{ _tag: "offered" }}
      />
    );

    expect(offered).toContain(
      "3 posts wait in this queue at the times they had."
    );

    const done = await render(
      "fr",
      <QueueReshuffleView
        action={null}
        count={3}
        state={{ _tag: "done", moved: 2, waiting: 3 }}
      />
    );

    expect(done).toContain("2 publications déplacées");
    expect(done).toContain("1 inchangée");
  });

  it("counts the posts holding a time still to come", () => {
    const waiting = waitingIn(
      queue({
        held: [
          { at: at("2026-12-01T08:00:00Z"), postId: "p1" },
          { at: at("2026-12-07T08:00:00Z"), postId: "p2" },
        ],
      }),
      at("2026-12-02T00:00:00Z")
    );

    expect(waiting).toBe(1);
  });
});

describe(QueueItemView, () => {
  it("shows a queue's week in order, its zone, its channels and that it is the default", async () => {
    const html = await render(
      "en",
      <QueueItemView channels={[channel]} queue={queue({})} upcoming={null} />
    );

    expect(
      missingFrom(html, [
        "Weekdays",
        "Default",
        "Monday, 9:00 AM · Tuesday, 5:30 PM, in Europe/Paris",
        "@peal_a",
      ])
    ).toStrictEqual([]);
  });

  it("says, in French, how many of its channels are gone", async () => {
    const html = await render(
      "fr",
      <QueueItemView channels={[]} queue={queue({})} upcoming={null} />
    );

    expect(html).toContain("1 canal de cette file n’est plus connecté");
    expect(html).toContain("lundi");
  });
});

describe(UpcomingSlotsView, () => {
  it("lists the coming slots on the queue's clock, free or taken, and the next free one", async () => {
    const html = await render(
      "en",
      <UpcomingSlotsView
        timeZone="Europe/Paris"
        upcoming={{
          _tag: "loaded",
          preview: {
            nextFree: at("2026-11-17T16:30:00Z"),
            noRoom: null,
            slots: [
              { at: at("2026-11-16T08:00:00Z"), postId: "p1" },
              { at: at("2026-11-17T16:30:00Z"), postId: null },
            ],
          },
        }}
      />
    );

    expect(
      missingFrom(html, [
        "Next slots, in Europe/Paris:",
        "Nov 16, 2026, 9:00 AM: taken",
        "Nov 17, 2026, 5:30 PM: free",
        "Next free slot: Nov 17, 2026, 5:30 PM.",
      ])
    ).toStrictEqual([]);
  });

  it("says why a queue has no room, and when it is still reading", async () => {
    const empty = await render(
      "en",
      <UpcomingSlotsView
        timeZone="UTC"
        upcoming={{
          _tag: "loaded",
          preview: { nextFree: null, noRoom: "noSlots", slots: [] },
        }}
      />
    );

    expect(empty).toContain("No free slot: the queue has no slot.");

    await expect(
      render(
        "fr",
        <UpcomingSlotsView timeZone="UTC" upcoming={{ _tag: "loading" }} />
      )
    ).resolves.toContain("Lecture des prochains créneaux");
  });
});

describe(QueueFieldsView, () => {
  it("offers a queue's name, zone, slots, channels and default", async () => {
    const html = await render(
      "en",
      <QueueFieldsView
        channels={[channel]}
        disabled={false}
        draft={{
          channelIds: ["a"],
          isDefault: false,
          name: "Weekdays",
          slots: [{ day: "friday", time: "08:15" }],
          timeZone: "Europe/Paris",
        }}
        dropped={0}
        error={{ key: "nameTaken" }}
        idPrefix="new"
        zones={["Europe/Paris", "UTC"]}
        onChange={noop}
      />
    );

    expect(
      missingFrom(html, [
        "The workspace already has a queue of this name.",
        "Time zone",
        "Friday, 8:15 AM",
        "Remove the slot Friday, 8:15 AM",
        "Add the slot",
        "Default queue",
      ])
    ).toStrictEqual([]);
  });
});

describe(QueueChoiceView, () => {
  const link = <span>Set up queues</span>;

  it("links to the settings when the workspace has no queue", async () => {
    const html = await render(
      "en",
      <QueueChoiceView
        disabled={false}
        settingsLink={link}
        state={{ _tag: "none" }}
        onChange={noop}
      />
    );

    expect(html).toContain("This workspace has no queue yet.");
    expect(html).toContain("Set up queues");
  });

  it("says it is reading, or could not read, the queues", async () => {
    await expect(
      render(
        "en",
        <QueueChoiceView
          disabled={false}
          settingsLink={link}
          state={{ _tag: "loading" }}
          onChange={noop}
        />
      )
    ).resolves.toContain("Reading the queues");
    await expect(
      render(
        "fr",
        <QueueChoiceView
          disabled={false}
          settingsLink={link}
          state={{ _tag: "failed" }}
          onChange={noop}
        />
      )
    ).resolves.toContain("Les files d’attente n’ont pas pu être lues.");
  });

  it("preselects the default queue and says where a post added now goes", async () => {
    const html = await render(
      "en",
      <QueueChoiceView
        disabled={false}
        settingsLink={link}
        state={{
          _tag: "ready",
          next: Option.some({
            nextFree: at("2026-11-16T08:00:00Z"),
            noRoom: null,
            slots: [],
          }),
          queueId: "q1",
          queues: [queue({})],
        }}
        onChange={noop}
      />
    );

    expect(
      missingFrom(html, [
        "Weekdays (default)",
        "Next free slot: Monday, November 16, 2026 at 9:00 AM (Europe/Paris)",
      ])
    ).toStrictEqual([]);
  });

  it("says a full queue has no slot to give", async () => {
    const html = await render(
      "fr",
      <QueueChoiceView
        disabled={false}
        settingsLink={link}
        state={{
          _tag: "ready",
          next: Option.some({ nextFree: null, noRoom: "full", slots: [] }),
          queueId: "q1",
          queues: [queue({ isDefault: false })],
        }}
        onChange={noop}
      />
    );

    expect(html).toContain(
      "Tous les créneaux des 366 prochains jours sont pris."
    );
  });
});

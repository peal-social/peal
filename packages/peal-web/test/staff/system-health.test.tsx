import { describe, expect, it } from "@effect/vitest";
import { DateTime, Exit, Option, Schema } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { DueAnswer } from "peal-domain-publishing/Post/Due.query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { StaffRefused } from "#api/staff.ts";
import {
  RateLimitsView,
  SystemHealthView,
} from "#components/staff/system-health.tsx";
import { offeredActions } from "#components/staff/user-actions.tsx";
import { loadMessages } from "#i18n/messages.ts";
import { banEndOf } from "#staff/accounts.ts";
import { staffErrorKey } from "#staff/errors.ts";
import { RateLimitsSchema, ServerHealthSchema } from "#staff/health.ts";

// The console's system and rate-limits pages, and what staff may do to an
// account. Synthetic ids only.

const render = async (node: ReactNode, locale: "en" | "fr" = "en") => {
  const messages = await loadMessages(locale);

  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
};

// What the server answers, as the wire carries it.
const due = Schema.decodeUnknownSync(Schema.toCodecJson(DueAnswer))({
  checkedAt: "2026-12-01T09:00:00Z",
  overdue: {
    posts: [
      {
        postId: "post_synthetic_late",
        scheduledAt: "2026-12-01T08:40:00Z",
        workspaceId: "ws_synthetic_1",
      },
    ],
    total: 1,
  },
  soon: {
    posts: [
      {
        postId: "post_synthetic_soon",
        scheduledAt: "2026-12-01T09:30:00Z",
        workspaceId: "ws_synthetic_2",
      },
    ],
    total: 3,
  },
});

const health = Schema.decodeUnknownSync(ServerHealthSchema)({
  checkedAt: "2026-12-01T09:00:00Z",
  cluster: {
    clustered: true,
    runners: { healthy: 2, registered: 3 },
    work: [
      {
        entityType: "ClusterCron/inboxComments",
        late: 4,
        oldestDueAt: "2026-12-01T08:50:00Z",
        waiting: 7,
      },
    ],
  },
  crons: [{ cron: "* * * * *", name: "inboxMessages" }],
  ready: false,
  release: "v2026.12.1",
});

const limits = Schema.decodeUnknownSync(RateLimitsSchema)({
  callers: [
    {
      clientId: null,
      count: 650,
      keyId: "key_synthetic_1",
      kind: "key",
      minute: "2026-12-01T08:59:00Z",
      overLimit: true,
      userId: null,
    },
    {
      clientId: "client_synthetic",
      count: 12,
      keyId: null,
      kind: "application",
      minute: "2026-12-01T08:58:00Z",
      overLimit: false,
      userId: "user_synthetic_1",
    },
  ],
  perMinute: 600,
  since: "2026-12-01T08:51:00Z",
  withoutPaymentMethod: 60,
});

describe("the system page", () => {
  it("says the server does not answer, the overdue and due posts, the cluster's work and the crons", async () => {
    const html = await render(<SystemHealthView due={due} health={health} />);

    expect(
      [
        "Does not answer",
        "v2026.12.1",
        "post_synthetic_late",
        "3 posts are due within the hour.",
        "/admin/workspaces/ws_synthetic_2",
        "2 runners answer, of 3 registered.",
        "ClusterCron/inboxComments",
        "inboxMessages",
      ].filter((text) => !html.includes(text))
    ).toStrictEqual([]);
  });

  it("says a server in memory has no cluster, in French too", async () => {
    const alone = {
      ...health,
      cluster: {
        clustered: false,
        runners: { healthy: 0, registered: 0 },
        work: [],
      },
    };

    await expect(
      render(<SystemHealthView due={due} health={alone} />, "fr")
    ).resolves.toContain("il n’a pas de cluster à lire");
  });
});

describe("the rate-limits page", () => {
  it("lists the busiest callers, by key or application and person, those over the limit marked", async () => {
    const html = await render(<RateLimitsView limits={limits} />);

    expect(html).toContain("Key key_synthetic_1");
    expect(html).toContain("650 (over the limit)");
    expect(html).toContain("Application client_synthetic");
    expect(html).toContain("/admin/users/user_synthetic_1");
  });

  it("says when nobody sent anything", async () => {
    await expect(
      render(<RateLimitsView limits={{ ...limits, callers: [] }} />)
    ).resolves.toContain("No key or application sent a request");
  });
});

describe("what staff may do to an account", () => {
  it("offers a ban to anyone but themselves, its lifting once banned, and acting as an account neither theirs, staff's nor banned", () => {
    expect(
      offeredActions({ banned: false, self: false, staff: false })
    ).toStrictEqual(["ban", "impersonate"]);
    expect(
      offeredActions({ banned: false, self: true, staff: true })
    ).toStrictEqual([]);
    expect(
      offeredActions({ banned: false, self: false, staff: true })
    ).toStrictEqual(["ban"]);
    expect(
      offeredActions({ banned: true, self: false, staff: false })
    ).toStrictEqual(["unban"]);
  });

  it("ends a ban after its days, or never", () => {
    const now = DateTime.makeUnsafe("2026-12-01T09:00:00Z");

    expect(banEndOf("forever", now)).toBeNull();
    expect(banEndOf("week", now)).toBe("2026-12-08T09:00:00.000Z");
    expect(banEndOf("month", now)).toBe("2026-12-31T09:00:00.000Z");
  });

  it("explains each refusal of an action on an account", () => {
    expect(
      [
        "OwnAccount",
        "StaffAccount",
        "AccountBanned",
        "AccountNotBanned",
        "BanEnded",
        "UserNotFound",
      ].map((tag) =>
        Option.getOrNull(
          staffErrorKey(Exit.fail(new StaffRefused({ status: 409, tag })))
        )
      )
    ).toStrictEqual([
      "self",
      "staff",
      "banned",
      "notBanned",
      "expired",
      "gone",
    ]);
  });
});

import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import type { ApprovalStep } from "peal-domain-publishing/Approval/ApprovalHistory.view";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { UserId } from "peal-domain-shared/User.id";
import { renderToStaticMarkup } from "react-dom/server";

import { ApprovalHistoryView } from "#components/review/approval-history-view.tsx";
import { loadMessages } from "#i18n/messages.ts";
import { requestsOf } from "#review/approval-history.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);
const first = RequestId.make("post-1/approval/1");
const second = RequestId.make("post-1/approval/2");
const asker = UserId.make("member-1");
const reviewer = UserId.make("member-2");

const schedule = {
  at: at("2026-12-05T09:00:00Z"),
  timeZone: TimeZone.make("Europe/Paris"),
};

const names = new Map<string, string>([
  [asker, "Ada"],
  [reviewer, "Grace"],
]);

const steps: readonly ApprovalStep[] = [
  {
    _tag: "Requested",
    requestId: first,
    by: asker,
    asker: "person",
    schedule,
    at: at("2026-12-01T09:00:00Z"),
  },
  {
    _tag: "Rejected",
    requestId: first,
    by: reviewer,
    comment: "Shorter, please",
    at: at("2026-12-01T10:00:00Z"),
  },
  {
    _tag: "Requested",
    requestId: second,
    by: asker,
    asker: "application",
    schedule,
    at: at("2026-12-01T11:00:00Z"),
  },
];

describe(requestsOf, () => {
  it("gives each request, newest first, with how it ended", () => {
    const requests = requestsOf(steps);

    expect(
      requests.map(({ requestId, status }) => [requestId, status])
    ).toStrictEqual([
      [second, "pending"],
      [first, "changesRequested"],
    ]);
    expect(requests[1]?.decision?.comment).toBe("Shorter, please");
  });
});

describe(ApprovalHistoryView, () => {
  it("names the asker and the reviewer, and shows what to change as text", async () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider
        locale="en"
        messages={await loadMessages("en")}
        timeZone="UTC"
      >
        <ApprovalHistoryView
          memberName={(id) => names.get(id) ?? null}
          requests={requestsOf(steps)}
        />
      </NextIntlClientProvider>
    );

    expect(html).toContain("Changes requested");
    expect(html).toContain("Asked by Ada");
    expect(html).toContain("Asked by Ada, through an application");
    expect(html).toContain("Decided by Grace");
    expect(html).toContain("Shorter, please");
  });
});

import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { Disclosure } from "peal-domain-legal/Request/Disclosure";
import { RequestRow } from "peal-domain-legal/Request/RequestIndex";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DisclosureTable } from "#components/staff/disclosure-table.tsx";
import { LegalAnswerView } from "#components/staff/legal-answer-view.tsx";
import { loadMessages } from "#i18n/messages.ts";

const render = async (node: ReactNode, locale: "en" | "fr" = "en") => {
  const messages = await loadMessages(locale);

  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
};

// What the legal model's `Answer` answers, as the wire carries it.
const disclosure = Schema.decodeUnknownSync(Schema.toCodecJson(Disclosure))({
  accounts: [
    {
      closedAt: "2026-10-05T12:00:00Z",
      identifiers: null,
      identity: { email: "ana@example.test", name: "Ana Synthetic" },
      payments: null,
      userId: "user_synthetic_1",
    },
  ],
  answeredAt: "2026-11-10T09:30:00Z",
  connections: [
    {
      address: "203.0.113.7",
      at: "2026-10-02T08:15:00Z",
      id: "request-synthetic-1",
      impersonatedBy: null,
      keyId: null,
      protocol: "https",
      signedInWith: "Session",
      userId: "user_synthetic_1",
      workspaceId: "ws_synthetic_1",
    },
  ],
  requestId: "019a6f10-0000-7000-8000-000000000001",
});

describe(LegalAnswerView, () => {
  it("shows what the request covered, and the record of the answer", async () => {
    const html = await render(<LegalAnswerView answer={disclosure} />);

    expect(html).toContain("019a6f10-0000-7000-8000-000000000001");
    expect(html).toContain("ana@example.test");
    expect(html).toContain("Ana Synthetic");
    expect(html).toContain("203.0.113.7");
  });

  it("says what the request did not cover, and shows none of it", async () => {
    const html = await render(<LegalAnswerView answer={disclosure} />);

    // How the account signed in, and how it paid.
    expect(html.split("Not covered by this request")).toHaveLength(3);

    const withoutConnections = await render(
      <LegalAnswerView answer={{ ...disclosure, connections: null }} />
    );

    expect(withoutConnections).not.toContain("203.0.113.7");
    expect(
      withoutConnections.split("Not covered by this request")
    ).toHaveLength(4);
  });

  it("says when nothing is held, in the reader's language", async () => {
    const empty = { ...disclosure, accounts: [], connections: [] };

    await expect(render(<LegalAnswerView answer={empty} />)).resolves.toContain(
      "No closed account is held for this subject."
    );
    await expect(render(<LegalAnswerView answer={empty} />)).resolves.toContain(
      "No connection is held for this subject in this period."
    );
    await expect(
      render(<LegalAnswerView answer={empty} />, "fr")
    ).resolves.toContain("Aucun compte fermé n’est conservé pour ce sujet.");
  });
});

describe(DisclosureTable, () => {
  // A record as the legal model's `Requests` lists it.
  const row = Schema.decodeUnknownSync(Schema.toCodecJson(RequestRow))({
    accounts: null,
    answeredAt: "2026-11-10T09:30:00Z",
    authority: "Synthetic public prosecutor",
    connections: null,
    covers: ["identity", "identifiers"],
    legalBasis: "Synthetic code, article 1",
    reference: "Synthetic requisition 2026-0001",
    requestId: "request-synthetic-1",
    since: null,
    staffId: "staff_synthetic_1",
    subject: { email: "ana@example.test" },
    until: null,
  });

  it("lists what was asked, never what was handed over, and says when it is not counted yet", async () => {
    const html = await render(<DisclosureTable rows={[row]} />);

    expect(html).toContain("Synthetic public prosecutor");
    expect(html).toContain("Identity, Sign-in");
    expect(html).toContain("Not counted yet");

    const counted = await render(
      <DisclosureTable rows={[{ ...row, accounts: 1, connections: 2 }]} />
    );

    expect(counted).toContain("1 closed account, 2 connections");
  });
});

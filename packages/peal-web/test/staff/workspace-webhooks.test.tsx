import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { Row } from "peal-domain-webhooks/Delivery/DeliveryIndex";
import { Overseen } from "peal-domain-webhooks/Endpoint/Oversight.view";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  DeliveriesView,
  EndpointsView,
} from "#components/staff/workspace-webhooks.tsx";
import { loadMessages } from "#i18n/messages.ts";

const render = async (node: ReactNode, locale: "en" | "fr" = "en") => {
  const messages = await loadMessages(locale);

  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
};

// What the webhooks model's staff `Oversight` and `Deliveries` answer, as
// the wire carries them.
const endpoint = Schema.decodeUnknownSync(Schema.toCodecJson(Overseen))({
  createdAt: "2026-11-01T10:00:00Z",
  endpointId: "endpoint_synthetic_1",
  eventTypes: 3,
  host: "hooks.example.test",
  socialAccounts: 0,
  status: { _tag: "Disabled", at: "2026-11-20T10:00:00Z", reason: "failing" },
  updatedAt: "2026-11-20T10:00:00Z",
});

const delivery = Schema.decodeUnknownSync(Schema.toCodecJson(Row))({
  attempts: [
    {
      at: "2026-11-20T09:00:00Z",
      durationMs: 120,
      number: 1,
      outcome: { _tag: "Answered", excerpt: null, status: 503 },
      run: 1,
    },
  ],
  createdAt: "2026-11-20T09:00:00Z",
  deliveryId: "delivery_synthetic_1",
  endpointId: "endpoint_synthetic_1",
  eventId: "event_synthetic_1",
  nextAttemptAt: null,
  reason: "exhausted",
  resourceId: "post_synthetic_1",
  run: 1,
  status: "failed",
  type: "post.published",
  workspaceId: "ws_synthetic_1",
});

describe("a workspace's webhooks, as staff read them", () => {
  it("shows each endpoint by its host and why it is off", async () => {
    const html = await render(<EndpointsView endpoints={[endpoint]} />);

    expect(html).toContain("hooks.example.test");
    expect(html).toContain("Turned off after days of failed deliveries");
  });

  it("shows each delivery by its endpoint's host, with the last status code, and the link to the next page", async () => {
    const html = await render(
      <DeliveriesView
        deliveries={[delivery]}
        hosts={{ endpoint_synthetic_1: "hooks.example.test" }}
        next={<span>The next page</span>}
      />
    );

    expect(html).toContain("hooks.example.test");
    expect(html).toContain("503");
    expect(html).toContain("Every attempt failed");
    expect(html).toContain("The next page");
  });

  it("says when there is nothing, in the reader's language", async () => {
    await expect(
      render(<EndpointsView endpoints={[]} />, "fr")
    ).resolves.toContain("Aucun point de terminaison de webhook.");
    await expect(
      render(<DeliveriesView deliveries={[]} hosts={{}} next={null} />)
    ).resolves.toContain("No delivery.");
  });
});

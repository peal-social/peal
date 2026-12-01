import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { Url } from "peal-domain-webhooks/Endpoint/Url";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  DeliveryLogView,
  EndpointFieldsView,
  EndpointItemView,
  WebhookSecretView,
} from "#components/webhooks/webhook-views.tsx";
import { loadMessages } from "#i18n/messages.ts";
import type { Endpoint } from "#webhooks/atoms.ts";
import type { Delivery } from "#webhooks/deliveries.ts";
import {
  draftOf,
  emptyDraft,
  withNewHeader,
} from "#webhooks/endpoint-draft.ts";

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

const at = (iso: string) => DateTime.makeUnsafe(iso);

// The texts among `expected` that the markup lacks.
const missingFrom = (html: string, expected: readonly string[]) =>
  expected.filter((text) => !html.includes(text));

const noop = () => {
  // Nothing changes while rendering to markup.
};

const on: Endpoint = {
  createdAt: at("2026-11-01T09:00:00Z"),
  description: "Synthetic receiver",
  endpointId: EndpointId.make("ep_synthetic_1"),
  eventTypes: ["post.published", "post.failed"],
  headerNames: [],
  socialAccountIds: [],
  status: { _tag: "Enabled" },
  updatedAt: at("2026-11-01T09:00:00Z"),
  url: Url.make("https://hooks.example.com/peal?source=test"),
};

const failing: Endpoint = {
  ...on,
  description: "",
  endpointId: EndpointId.make("ep_synthetic_2"),
  eventTypes: ["social_account.reconnect_needed"],
  status: {
    _tag: "Disabled",
    at: at("2026-11-08T10:30:00Z"),
    reason: "failing",
  },
  url: Url.make("https://receiver.example.org/hooks"),
};

const delivery: Delivery = {
  attempts: [
    {
      at: at("2026-11-10T09:00:01Z"),
      durationMs: 182,
      number: 1,
      outcome: { _tag: "Answered", excerpt: null, status: 204 },
      run: 1,
    },
  ],
  createdAt: at("2026-11-10T09:00:00Z"),
  deliveryId: DeliveryId.make("evt_synthetic_a~ep_synthetic_1"),
  endpointId: EndpointId.make("ep_synthetic_1"),
  eventId: EventId.make("evt_synthetic_a"),
  nextAttemptAt: null,
  reason: null,
  resourceId: "post_synthetic",
  run: 1,
  status: "succeeded",
  type: "post.published",
  workspaceId: WorkspaceId.make("ws_synthetic"),
};

describe(EndpointItemView, () => {
  it("shows an endpoint that is on: its address, what it is for and its events", async () => {
    const html = await render(
      "en",
      <ul>
        <EndpointItemView
          endpoint={on}
          actions={<button type="button">Edit</button>}
        />
      </ul>
    );

    expect(
      missingFrom(html, [
        "https://hooks.example.com/peal?source=test",
        "Synthetic receiver",
        ">On<",
        "A post goes live on a channel",
        "post.failed",
      ])
    ).toStrictEqual([]);
    expect(html).not.toContain("turned it off");
  });

  it("says when and why Peal turned an endpoint off", async () => {
    const [english, french] = await Promise.all([
      render("en", <EndpointItemView endpoint={failing} />),
      render("fr", <EndpointItemView endpoint={failing} />),
    ]);

    expect(english).toContain(">Off<");
    expect(english).toContain(
      "Peal turned it off on Nov 8, 2026: every delivery had failed for 5 days. Fix the receiver, then turn it back on."
    );
    expect(
      missingFrom(english, [
        "A channel must be reconnected",
        "social_account.reconnect_needed",
      ])
    ).toStrictEqual([]);
    expect(french).toContain(">Désactivé<");
    expect(french).toContain(
      "Peal l’a désactivé le 8 nov. 2026 : toutes les livraisons échouaient depuis 5 jours."
    );
  });

  it("warns that every delivery fails, and until when the previous secret signs", async () => {
    const standing = {
      failingSince: at("2026-11-30T09:00:00Z"),
      previousSecretExpiresAt: at("2026-12-02T09:00:00Z"),
    };

    const [english, french] = await Promise.all([
      render("en", <EndpointItemView endpoint={on} standing={standing} />),
      render("fr", <EndpointItemView endpoint={on} standing={standing} />),
    ]);

    expect(
      missingFrom(english, [
        "Every delivery has failed since Nov 30, 2026 at 9:00",
        "Peal turns the endpoint off.",
        "still signs deliveries until Dec 2, 2026 at 9:00",
      ])
    ).toStrictEqual([]);
    expect(french).toContain(
      "Toutes les livraisons échouent depuis le 30 nov. 2026"
    );
  });

  it("says nothing of failures once an endpoint is off, nor without a standing", async () => {
    const standing = {
      failingSince: at("2026-11-30T09:00:00Z"),
      previousSecretExpiresAt: null,
    };

    const off = await render(
      "en",
      <EndpointItemView endpoint={failing} standing={standing} />
    );

    const unknown = await render("en", <EndpointItemView endpoint={on} />);

    expect(off).not.toContain("Every delivery has failed since");
    expect(unknown).not.toContain("Every delivery has failed since");
    expect(unknown).not.toContain("still signs deliveries");
  });
});

describe(WebhookSecretView, () => {
  it("shows the secret once, to copy, and says it is not shown again", async () => {
    const html = await render(
      "en",
      <WebhookSecretView
        rotated={false}
        secret="whsec_synthetic_1"
        onDone={noop}
      />
    );

    expect(html).toContain(
      'value="whsec_synthetic_1"'
    );
    expect(html).toContain("it is not shown again");
    expect(html).toContain("Copy");
    expect(html).toContain("I saved it");
  });

  it("names a rotated secret as the new one, in French", async () => {
    const html = await render(
      "fr",
      <WebhookSecretView rotated secret="whsec_synthetic_2" onDone={noop} />
    );

    expect(html).toContain("Le nouveau secret de signature");
    expect(html).toContain("il ne sera plus affiché");
  });
});

describe(DeliveryLogView, () => {
  const attempt = (
    number: number,
    durationMs: number,
    outcome: Delivery["attempts"][number]["outcome"]
  ): Delivery["attempts"][number] => ({
    at: at("2026-11-10T09:00:05Z"),
    durationMs,
    number,
    outcome,
    run: 1,
  });

  const pending: Delivery = {
    ...delivery,
    attempts: [1, 2].map((number) =>
      attempt(number, 15_000, { _tag: "Unanswered", reason: "timeout" })
    ),
    deliveryId: DeliveryId.make("evt_synthetic_c~ep_synthetic_1"),
    nextAttemptAt: at("2026-11-10T09:05:05Z"),
    status: "pending",
  };

  const failed: Delivery = {
    ...delivery,
    attempts: [1, 2, 3, 4, 5, 6, 7, 8].map((number) =>
      attempt(number, 90, {
        _tag: "Answered",
        excerpt: '{"error": "signature mismatch"}',
        status: 401,
      })
    ),
    deliveryId: DeliveryId.make("evt_synthetic_d~ep_synthetic_1"),
    reason: "exhausted",
    status: "failed",
    type: "webhook.test",
  };

  it("shows a row for each delivery, whatever its status", async () => {
    const html = await render(
      "en",
      <DeliveryLogView
        deliveries={[delivery, pending, failed]}
        actionFor={({ deliveryId }) => (
          <button type="button" data-delivery={deliveryId}>
            Send again
          </button>
        )}
      />
    );

    expect(
      missingFrom(html, [
        "Delivered",
        "HTTP 204",
        "182 ms",
        "1 of 8",
        "Pending",
        "No answer in time",
        "Next attempt Nov 10, 2026 at 9:05 AM",
        "Failed",
        "Every attempt failed",
        "HTTP 401",
        "{&quot;error&quot;: &quot;signature mismatch&quot;}",
        "Test event",
        'data-delivery="evt_synthetic_d~ep_synthetic_1"',
      ])
    ).toStrictEqual([]);
  });

  it("writes the statuses in French", async () => {
    const html = await render(
      "fr",
      <DeliveryLogView deliveries={[delivery, pending, failed]} />
    );

    expect(html).toContain("Livrée");
    expect(html).toContain("En attente");
    expect(html).toContain("Échouée");
    expect(html).toContain("2 sur 8");
  });
});

describe(EndpointFieldsView, () => {
  it("explains a refused address above the fields", async () => {
    const [english, french] = await Promise.all([
      render(
        "en",
        <EndpointFieldsView
          channels={[]}
          draft={{ ...emptyDraft, url: "https://10.0.0.8/hooks" }}
          error={{ key: "urlRefused", reason: "notPublic" }}
          disabled={false}
          idPrefix="new"
          withEnabled
          onChange={noop}
        />
      ),
      render(
        "fr",
        <EndpointFieldsView
          channels={[]}
          draft={emptyDraft}
          error={{ key: "urlRefused", reason: "notHttps" }}
          disabled={false}
          idPrefix="new"
          withEnabled
          onChange={noop}
        />
      ),
    ]);

    expect(english).toContain('role="alert"');
    expect(english).toContain(
      "The address’s host is not public, so Peal does not send requests to it."
    );
    expect(english).toContain('value="https://10.0.0.8/hooks"');
    expect(english).toContain("All events");
    expect(french).toContain(
      "L’adresse doit être en HTTPS, sur le port par défaut."
    );
  });

  it("says how many endpoints a workspace may have", async () => {
    const html = await render(
      "en",
      <EndpointFieldsView
        channels={[]}
        draft={emptyDraft}
        error={{ allowed: 10, key: "tooMany" }}
        disabled={false}
        idPrefix="new"
        withEnabled={false}
        onChange={noop}
      />
    );

    expect(html).toContain(
      "The workspace already has 10 endpoints, the most it may. Delete one first."
    );
  });
});

describe("an endpoint's filters, in the views", () => {
  it("offers the channels", async () => {
    const [english, french] = await Promise.all(
      (["en", "fr"] as const).map(
        async (locale) =>
          await render(
            locale,
            <EndpointFieldsView
              channels={[
                {
                  id: "00000000-0000-7000-8000-0000000000c1",
                  label: "@peal_example",
                },
              ]}
              draft={emptyDraft}
              error={null}
              disabled={false}
              idPrefix="edit"
              withEnabled={false}
              onChange={noop}
            />
          )
      )
    );

    expect(
      missingFrom(english ?? "", ["Only these channels", "@peal_example"])
    ).toStrictEqual([]);
    expect(missingFrom(french ?? "", ["Seulement ces chaînes"])).toStrictEqual(
      []
    );
  });

  it("shows the channels it hears that are no longer connected, ticked, to take off", async () => {
    const [english, french] = await Promise.all(
      (["en", "fr"] as const).map(
        async (locale) =>
          await render(
            locale,
            <EndpointFieldsView
              channels={[]}
              draft={{
                ...emptyDraft,
                socialAccountIds: new Set(["sa_synthetic_gone"]),
              }}
              error={null}
              disabled={false}
              idPrefix="edit"
              withEnabled={false}
              onChange={noop}
            />
          )
      )
    );

    expect(
      missingFrom(english ?? "", [
        "A channel no longer connected (sa_synthetic_gone)",
        "edit-webhook-channel-sa_synthetic_gone",
        "Untick a channel no longer connected to stop filtering on it.",
      ])
    ).toStrictEqual([]);
    expect(
      missingFrom(french ?? "", [
        "Une chaîne qui n’est plus connectée (sa_synthetic_gone)",
      ])
    ).toStrictEqual([]);
  });

  it("says what an endpoint listens to", async () => {
    const html = await render(
      "en",
      <EndpointItemView
        endpoint={{
          ...on,
          socialAccountIds: [SocialAccountId.make("sa_synthetic_1")],
        }}
      />
    );

    expect(
      missingFrom(html, [
        "Only events about 1 channel, and those about no channel",
      ])
    ).toStrictEqual([]);
  });

  it("names each delivery's endpoint in the log across endpoints", async () => {
    const html = await render(
      "fr",
      <DeliveryLogView
        deliveries={[delivery]}
        endpointOf={() => "hooks.example.com"}
      />
    );

    expect(
      missingFrom(html, ["Point de terminaison", "hooks.example.com"])
    ).toStrictEqual([]);
  });
});

describe("an endpoint's headers, in the views", () => {
  it("shows a saved header by its name, its value as set, and lets one be added", async () => {
    const draft = withNewHeader(
      draftOf({ ...on, headerNames: ["Authorization"] })
    );

    const [english, french] = await Promise.all(
      (["en", "fr"] as const).map(
        async (locale) =>
          await render(
            locale,
            <EndpointFieldsView
              channels={[]}
              draft={draft}
              error={null}
              disabled={false}
              idPrefix="edit"
              withEnabled={false}
              onChange={noop}
            />
          )
      )
    );

    expect(
      missingFrom(english ?? "", [
        "Headers of your own",
        'value="Authorization"',
        'placeholder="set"',
        'type="password"',
        "Remove the header Authorization",
        "Remove this header",
        "Add a header",
      ])
    ).toStrictEqual([]);
    expect(
      missingFrom(french ?? "", [
        "Des en-têtes à vous",
        'placeholder="défini"',
        "Ajouter un en-tête",
      ])
    ).toStrictEqual([]);
  });

  it("asks for each saved value again once the address moves to another host", async () => {
    const moved = {
      ...draftOf({ ...on, headerNames: ["Authorization"] }),
      url: "https://elsewhere.example.com/peal",
    };

    const [english, french] = await Promise.all(
      (["en", "fr"] as const).map(
        async (locale) =>
          await render(
            locale,
            <EndpointFieldsView
              channels={[]}
              draft={moved}
              error={null}
              disabled={false}
              idPrefix="edit"
              withEnabled={false}
              onChange={noop}
            />
          )
      )
    );

    expect(
      missingFrom(english ?? "", [
        "The new address is on another host: type each header’s value again, or remove the header. Peal never sends a saved value to another host.",
        "required",
      ])
    ).toStrictEqual([]);
    expect(english).not.toContain('placeholder="set"');
    expect(
      missingFrom(french ?? "", [
        "La nouvelle adresse est sur un autre hôte : saisissez de nouveau la valeur de chaque en-tête, ou retirez l’en-tête. Peal n’envoie jamais une valeur enregistrée à un autre hôte.",
      ])
    ).toStrictEqual([]);
  });

  it("names an endpoint's headers, never their values", async () => {
    const html = await render(
      "en",
      <EndpointItemView endpoint={{ ...on, headerNames: ["Authorization"] }} />
    );

    expect(html).toContain("Headers: Authorization");
  });
});

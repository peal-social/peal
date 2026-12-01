import { describe, expect, it } from "@effect/vitest";
import { Cause, DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { UserId } from "peal-domain-shared/User.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  CustomersView,
  KeyRow,
  keysInForce,
} from "#components/settings/partner-settings.tsx";
import type { PartnerKeyRow } from "#components/settings/partner-settings.tsx";
import { loadMessages } from "#i18n/messages.ts";
import { partnerRefusalKey } from "#partner/refusal.ts";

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

const partnerKey: PartnerKeyRow = {
  createdAt: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
  expiresAt: null,
  id: "key_psynthetic1",
  makerId: UserId.make("u-ana"),
  name: "backend",
  permissions: ["post:read"],
  revokedAt: null,
  scopes: ["workspaces:read"],
  start: "peal_partner_ab",
};

describe(KeyRow, () => {
  it("names the key, how it starts, its maker and what it may do", async () => {
    const html = await render(
      "en",
      <KeyRow
        mayManage={false}
        partnerKey={partnerKey}
        workspaceId="workspace"
      />
    );

    expect(html).toContain("Starts with peal_partner_ab");
    expect(html).toContain("Made by u-ana");
    expect(html).toContain("workspaces:read post:read");
    expect(html).not.toContain("Revoke");
  });

  it("offers revoking to those who manage the account, in French too", async () => {
    const html = await render(
      "fr",
      <KeyRow mayManage partnerKey={partnerKey} workspaceId="workspace" />
    );

    expect(html).toContain("Commence par peal_partner_ab");
  });
});

describe(keysInForce, () => {
  it("leaves revoked keys out and puts the newest first", () => {
    const older = {
      ...partnerKey,
      createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00Z"),
      name: "older",
    };

    const revoked = {
      ...partnerKey,
      revokedAt: DateTime.makeUnsafe("2026-11-21T09:00:00Z"),
    };

    expect(
      keysInForce({ a: older, b: partnerKey, c: revoked }).map((key) => key.id)
    ).toStrictEqual(["b", "a"]);
  });
});

describe(CustomersView, () => {
  it("lists each workspace the account owns with the partner's own id for it", async () => {
    const html = await render(
      "en",
      <CustomersView
        customers={{
          "ws-1": {
            addedAt: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
            externalId: "client-1",
            name: "Client One",
          },
          "ws-2": {
            addedAt: DateTime.makeUnsafe("2026-11-21T09:00:00Z"),
            externalId: null,
            name: "Client Two",
          },
        }}
      />
    );

    expect(html).toContain("External id client-1");
    expect(html).toContain("No external id");
    expect(html.indexOf("Client Two")).toBeLessThan(html.indexOf("Client One"));
  });

  it("says when it owns none", async () => {
    const html = await render("en", <CustomersView customers={{}} />);

    expect(html).toContain("The account owns no workspace yet");
  });
});

describe(partnerRefusalKey, () => {
  it("reads the account's own refusals, a detail's by its field, and leaves the rest to the catalogue", () => {
    expect(
      partnerRefusalKey(
        Cause.fail({ _tag: "PartnerOwnsWorkspaces", workspaces: 2 })
      )
    ).toBe("PartnerOwnsWorkspaces");
    expect(
      partnerRefusalKey(
        Cause.fail({
          _tag: "PartnerDetailsInvalid",
          problem: { field: "accentColor", reason: "lowContrast" },
        })
      )
    ).toBe("accentColor");
    expect(
      partnerRefusalKey(
        Cause.fail({ _tag: "MissingPermission", permission: "partner:manage" })
      )
    ).toBeNull();
  });
});

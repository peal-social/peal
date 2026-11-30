import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { KeyRow, keysOf } from "#components/settings/api-keys.tsx";
import type { ApiKey } from "#components/settings/api-keys.tsx";
import { loadMessages } from "#i18n/messages.ts";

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

const apiKey: ApiKey = {
  createdAt: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
  expiresAt: null,
  id: "key_synthetic1",
  makerId: "ana",
  name: "deploy",
  permissions: ["post:read"],
  revokedAt: null,
  start: "peal_ab",
};

describe(KeyRow, () => {
  it("names who made the key, its start and its permissions", async () => {
    const html = await render(
      "en",
      <KeyRow apiKey={apiKey} mayRevoke={false} workspaceId="workspace" />
    );

    expect(html).toContain("Made by ana");
    expect(html).toContain("peal_ab");
    expect(html).toContain("post:read");
    expect(html).not.toContain("Revoke");
  });

  it("offers to revoke it, in French", async () => {
    const html = await render(
      "fr",
      <KeyRow apiKey={apiKey} mayRevoke workspaceId="workspace" />
    );

    expect(html).toContain("Révoquer");
  });
});

describe(keysOf, () => {
  it("lists the keys in force, newest first", () => {
    const older = {
      ...apiKey,
      createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00Z"),
      name: "older",
    };

    const revoked = {
      ...apiKey,
      name: "revoked",
      revokedAt: DateTime.makeUnsafe("2026-11-21T09:00:00Z"),
    };

    expect(
      keysOf({ a: older, b: apiKey, c: revoked }).map(({ id, name }) => [
        id,
        name,
      ])
    ).toStrictEqual([
      ["b", "deploy"],
      ["a", "older"],
    ]);
  });
});

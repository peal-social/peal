import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";

import { ConnectedAppsView } from "#components/account/connected-apps-list.tsx";
import { LastOwnerOf } from "#components/account/last-owner-of.tsx";

import { render } from "../two-step/render.tsx";

// What Revoke calls: nothing in a test that renders the view.
const revoked = (): void => {
  // Rendered only: nothing is clicked.
};

describe(ConnectedAppsView, () => {
  it("names each application, since when it acts and what it may do, and offers Revoke for each", async () => {
    const html = await render(
      "en",
      <ConnectedAppsView
        apps={[
          {
            authorizedAt: Option.some(
              DateTime.makeUnsafe("2026-11-20T10:00:00Z")
            ),
            clientId: "peal-cli",
            id: "consent_1",
            name: Option.none(),
            scopes: ["openid", "workspace:publish"],
          },
          {
            authorizedAt: Option.none(),
            clientId: "client_synthetic",
            id: "consent_2",
            name: Option.some("Example assistant"),
            scopes: ["openid"],
          },
        ]}
        onRevoke={revoked}
      />
    );

    expect(html).toContain("Peal command line");
    expect(html).toContain("Authorized Nov 20, 2026");
    expect(html).toContain("openid workspace:publish");
    expect(html).toContain("Example assistant");
    expect(html).toContain('aria-label="Revoke Example assistant"');
  });

  it("says none acts for the person, in French too", async () => {
    await expect(
      render("fr", <ConnectedAppsView apps={[]} />)
    ).resolves.toContain("Aucune application");
  });
});

describe(LastOwnerOf, () => {
  it("lists the workspaces that need another owner first", async () => {
    const html = await render(
      "en",
      <LastOwnerOf
        workspaces={[{ name: "Studio Nord", workspaceId: "ws_nord" }]}
        link={({ name, workspaceId }) => (
          <a href={`/${workspaceId}/settings/members`}>{name}</a>
        )}
      />
    );

    expect(html).toContain("These workspaces need another owner");
    expect(html).toContain(
      '<a href="/ws_nord/settings/members">Studio Nord</a>'
    );
  });
});

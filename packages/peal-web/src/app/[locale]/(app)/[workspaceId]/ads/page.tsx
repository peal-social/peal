import { Effect } from "effect";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { AdsScreen } from "#components/ads/ads-screen.tsx";
import { routing } from "#i18n/routing.ts";
import { docsUrlConfig } from "#shell/docs-url.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A workspace's ad accounts, their campaigns and what they may spend, for
// members who may read its ads. Disconnecting takes ads:manage, and
// deciding what an account may spend ads:authorize, which owners hold.
// Connecting Google Ads links its disclosure to the docs' Google Ads
// section, where the operator publishes docs (PEAL_DOCS_URL).
const AdsPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/ads">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);
  const may = new Set(membership.permissions);

  if (!may.has("ads:read")) {
    notFound();
  }

  const docsUrl = await Effect.runPromise(docsUrlConfig);

  return (
    <AdsScreen
      docsUrl={
        docsUrl === null
          ? null
          : new URL(
              locale === "fr"
                ? "fr/guides/engage/ads#google"
                : "guides/engage/ads#google",
              docsUrl.endsWith("/") ? docsUrl : `${docsUrl}/`
            ).href
      }
      workspaceId={membership.id}
      rights={{
        authorize: may.has("ads:authorize"),
        manage: may.has("ads:manage"),
      }}
    />
  );
};

export const generateMetadata = workspacePageTitle("ads");

export default AdsPage;

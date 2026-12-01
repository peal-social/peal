"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import type { ChannelPlatform } from "peal-contract/platform";
import { useState } from "react";

import { rosterAtom } from "#channels/accounts.ts";
import { connectablesAtom } from "#channels/connect-api.ts";
import type { Connectable } from "#channels/connect-api.ts";
import {
  channelCategories,
  channelFeatures,
  defaultCounted,
} from "#channels/platform-features.ts";
import {
  LoadFailed,
  Loading,
} from "#components/channels/channels-settings.tsx";
import {
  ConnectForm,
  connectablesOf,
} from "#components/channels/connect-forms.tsx";
import { PlatformCatalogueView } from "#components/channels/platform-catalogue-view.tsx";
import type { CatalogueFilter } from "#components/channels/platform-catalogue-view.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { AppLink } from "#components/shell/app-link.tsx";
import { PageTitle } from "#components/shell/frame-view.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { usePathname, useRouter } from "#i18n/navigation.ts";

interface Params {
  readonly get: (name: string) => string | null;
}

// The catalogue's type and features as the address says them; what it
// does not know is left out.
const catalogueOf = (params: Params) => {
  const features = new Set((params.get("feature") ?? "").split(","));

  return {
    category:
      channelCategories.find((category) => category === params.get("type")) ??
      null,
    features: channelFeatures.filter((feature) => features.has(feature)),
  };
};

const catalogueQueryOf = (filter: CatalogueFilter): string => {
  const query = new URLSearchParams();

  if (filter.category !== null) {
    query.set("type", filter.category);
  }

  if (filter.features.length > 0) {
    query.set("feature", filter.features.join(","));
  }

  return query.toString().replaceAll("%2C", ",");
};

// How many of the workspace's channels each platform holds; none while
// they load.
const useConnectedCounts = (
  workspaceId: string
): ReadonlyMap<ChannelPlatform, number> => {
  const channels = useAtomValue(rosterAtom(workspaceId));
  const counts = new Map<ChannelPlatform, number>();

  if (AsyncResult.isSuccess(channels)) {
    for (const { platform } of channels.value) {
      counts.set(platform, (counts.get(platform) ?? 0) + 1);
    }
  }

  return counts;
};

const Catalogue = ({
  connectable,
  workspaceId,
}: {
  readonly connectable: readonly Connectable[];
  readonly workspaceId: string;
}) => {
  const workspaceHref = useWorkspaceHref();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const asked = catalogueOf(params);
  const [query, setQuery] = useState("");
  const connected = useConnectedCounts(workspaceId);

  const onFilter = (next: CatalogueFilter) => {
    setQuery(next.query);

    const written = catalogueQueryOf(next);

    if (written !== catalogueQueryOf({ ...asked, query: "" })) {
      router.replace(written === "" ? pathname : `${pathname}?${written}`, {
        scroll: false,
      });
    }
  };

  return (
    <PlatformCatalogueView
      connected={connected}
      counted={defaultCounted}
      filter={{ ...asked, query }}
      platforms={connectablesOf(connectable)}
      hrefOf={(platform) =>
        workspaceHref(workspaceId, `/channels/new/${platform}`)
      }
      link={AppLink}
      onFilter={onFilter}
    />
  );
};

// One platform's form, the platform named in the header's breadcrumb
// (Channels › New channel › Mastodon), whose steps lead back. With
// `?account=` (a channel's Reconnect), it connects that channel again.
const PlatformForm = ({
  connectable,
  platform,
  workspaceId,
}: {
  readonly connectable: readonly Connectable[];
  readonly platform: ChannelPlatform;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ChannelsPage");
  const workspaceHref = useWorkspaceHref();
  const router = useRouter();
  const account = useSearchParams().get("account");
  const offered = connectable.find((each) => each.platform === platform);

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageTitle>{t("platform", { platform })}</PageTitle>
      {offered === undefined ? null : (
        <ConnectForm
          account={account}
          connectable={offered}
          platform={platform}
          onConnected={() => {
            router.replace(workspaceHref(workspaceId, "/channels"));
          }}
          workspaceId={workspaceId}
        />
      )}
      {offered === undefined ? (
        <p className="text-muted-foreground text-sm">
          {t("catalogue.unknown")}
        </p>
      ) : null}
    </div>
  );
};

// What the server connects, read by the browser with the member's session:
// the catalogue, or one platform's form.
const LoadedNewChannel = ({
  platform,
  workspaceId,
}: {
  readonly platform: ChannelPlatform | null;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("PlatformConnect");
  const platforms = useAtomValue(connectablesAtom);
  const handleRetry = useAtomRefresh(connectablesAtom);

  if (AsyncResult.isFailure(platforms)) {
    return <LoadFailed message={t("loadFailed")} onRetry={handleRetry} />;
  }

  if (!AsyncResult.isSuccess(platforms)) {
    return <Loading />;
  }

  return platform === null ? (
    <Catalogue connectable={platforms.value} workspaceId={workspaceId} />
  ) : (
    <PlatformForm
      connectable={platforms.value}
      platform={platform}
      workspaceId={workspaceId}
    />
  );
};

/**
 * New channel: the platforms this server connects, to pick one; with a
 * `platform`, its form (`…/channels/new/<platform>`), where the member
 * signs in on the platform or gives what it asks. A member who may not
 * connect is told who can.
 */
export const NewChannel = ({
  canConnect,
  platform = null,
  workspaceId,
}: {
  readonly canConnect: boolean;
  readonly platform?: ChannelPlatform | null;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ChannelsPage");
  const hydrated = useHydrated();

  if (!canConnect) {
    return <p className="text-muted-foreground text-sm">{t("noPermission")}</p>;
  }

  return hydrated ? (
    <LoadedNewChannel platform={platform} workspaceId={workspaceId} />
  ) : (
    <Loading />
  );
};

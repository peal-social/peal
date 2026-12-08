import { type AppSettings, settingsOf } from "peal-server/Docker/Settings";
import { type EnvironmentName, environments } from "peal-stacks-topology";

/**
 * Derives `AppSettings` for Peal's server stages (`sandbox`, `production`)
 * with URLs sourced directly from `peal-stacks-topology`.
 */
export const serverStageSettings = (stage: EnvironmentName): AppSettings => {
  const topology = environments[stage];
  return {
    ...settingsOf(stage),
    publicUrl: topology.urls.app,
    shortLinkBase: topology.urls.shortLinkBase,
    siteUrl: topology.urls.site,
    docsUrl: topology.urls.docs,
  };
};

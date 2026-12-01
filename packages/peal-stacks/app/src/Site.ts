import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { EdgeNetwork, edgeOrigins } from "peal-server/Docker/Edge";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { Settings } from "peal-server/Docker/Settings";
import { RepositoryImage } from "./RepositoryImage.ts";

/**
 * The marketing site and the docs as static files, on unprivileged nginx
 * (`packages/peal-docker/static.Dockerfile`): the site on 8080, the docs on
 * 8081, reached by the tunnel's connector on the site's edge network. Their
 * settings are build arguments: a change builds a new image. The
 * measurement settings stay unset here, so measurement is off; production
 * turns it on by giving them (`SITE_POSTHOG_*`, `DOCS_POSTHOG_*`) to this
 * build once the owner moves them from the vault.
 */
export const Site = Effect.gen(function* () {
  const swarm = yield* Swarm;
  const settings = yield* Settings;
  const network = yield* EdgeNetwork(edgeOrigins.site.network);
  const image = yield* RepositoryImage(
    "SiteImage",
    "static",
    [
      "packages/peal-site",
      "packages/peal-docs",
      "packages/peal-contract",
      "packages/peal-ui",
      "packages/peal-domain/publishing",
      "packages/peal-domain/shared",
    ],
    {
      SITE_URL: settings.siteUrl,
      SITE_APP_URL: settings.publicUrl,
      SITE_DOCS_URL: settings.docsUrl,
      DOCS_SITE_URL: settings.docsUrl,
      DOCS_APP_URL: settings.publicUrl,
    },
  );
  const scratch = yield* Docker.Volume("SiteScratch", yield* Engine);
  return yield* Docker.Service("Site", {
    context: swarm,
    image: image.imageRef,
    replicas: 1,
    networks: [{ name: network.name, aliases: [edgeOrigins.site.alias] }],
    // nginx writes its pid and buffers under /tmp. A swarm service takes no
    // tmpfs (Alchemy's `Docker.Service` mounts volumes and binds only), so
    // a volume of its own is the one writable place of a read-only root.
    volumes: [{ hostPath: scratch.name, containerPath: "/tmp" }],
    readOnlyRootFs: true,
    healthcheck: {
      cmd: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/", "http://127.0.0.1:8081/"],
      interval: "10s",
      timeout: "5s",
      retries: 3,
      startPeriod: "10s",
    },
    updateConfig: { parallelism: 1, order: "start-first", failureAction: "rollback" },
  });
});

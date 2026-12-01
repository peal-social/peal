import * as Docker from "@alchemy.run/docker";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Output from "alchemy/Output";
import * as Redacted from "effect/Redacted";
import type { AppInputs } from "./Inputs.ts";
import { EdgeNetwork, edgeOrigins } from "peal-server/Docker/Edge";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { nodeMemoryOptions } from "peal-server/Docker/Memory";
import { Settings } from "peal-server/Docker/Settings";
import { RepositoryImage } from "./RepositoryImage.ts";

/**
 * The docs as a Node server, for the assistant
 * (`packages/peal-docker/docs.Dockerfile`), where a stage serves its docs so.
 * The assistant's model is a build argument (`DOCS_ASSISTANT_MODEL`, which
 * the build refuses to go without); its key, `DOCS_ANTHROPIC_API_KEY`, a
 * secret setting read at deploy; the Turnstile keys come from the
 * Environment stack. The tunnel's connector reaches it on the docs' edge
 * network.
 */
export const DocsServer = (turnstile: AppInputs["docsTurnstile"]) =>
  Effect.gen(function* () {
    const swarm = yield* Swarm;
    const settings = yield* Settings;
    const model = yield* Config.String("DOCS_ASSISTANT_MODEL");
    const apiKey = yield* Config.Redacted("DOCS_ANTHROPIC_API_KEY");
    const network = yield* EdgeNetwork(edgeOrigins.docsServer.network);
    // The widget exists on the stages whose docs are served so (the
    // Environment stack's `docsWidget`); without one the docs ask nobody.
    const siteKey = turnstile.pipe(Output.map((keys) => keys?.siteKey ?? ""));
    const secretKey = turnstile.pipe(Output.map((keys) => keys?.secretKey ?? Redacted.make("")));
    const image = yield* RepositoryImage(
      "DocsServerImage",
      "docs",
      [
        "packages/peal-docs",
        "packages/peal-contract",
        "packages/peal-ui",
        "packages/peal-domain/publishing",
        "packages/peal-domain/shared",
      ],
      { DOCS_ASSISTANT_MODEL: model, DOCS_SITE_URL: settings.docsUrl, DOCS_APP_URL: settings.publicUrl },
      { DOCS_TURNSTILE_SITE_KEY: siteKey },
    );
    const scratch = yield* Docker.Volume("DocsServerScratch", yield* Engine);
    return yield* Docker.Service("DocsServer", {
      context: swarm,
      image: image.imageRef,
      replicas: 1,
      environment: {
        DOCS_ANTHROPIC_API_KEY: apiKey,
        AUTH_IP_HEADERS: "cf-connecting-ip",
        DOCS_TURNSTILE_SECRET_KEY: secretKey,
        NODE_OPTIONS: nodeMemoryOptions("docsServer"),
      },
      networks: [{ name: network.name, aliases: [edgeOrigins.docsServer.alias] }],
      volumes: [{ hostPath: scratch.name, containerPath: "/tmp" }],
      readOnlyRootFs: true,
      healthcheck: {
        cmd: [
          "CMD",
          "node",
          "--eval",
          "fetch(`http://127.0.0.1:${process.env.PORT}/`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));",
        ],
        interval: "10s",
        timeout: "5s",
        retries: 3,
        startPeriod: "30s",
      },
      updateConfig: { parallelism: 1, order: "start-first", failureAction: "rollback" },
      stopGracePeriod: "30s",
    });
  });

import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import type { LinkIndex } from "../src/Clicks/LinkIndex.ts";
import { MemoryLinkIndex } from "../src/Clicks/LinkIndex.ts";
import { InternalApi } from "../src/InternalApi.api.ts";
import { ShortLinks, ShortLinksHandlers } from "../src/ShortLinks.model.ts";
import { WorkspaceApi } from "../src/WorkspaceApi.api.ts";
import { SessionLive } from "./Session.ts";

/**
 * The model, with the session middleware its Apis declare and the
 * InternalApi's client for `follow` and `issue`, on the platform and index
 * you give it. Only those two Layers change between targets: memory in
 * tests, Effect Cluster entities and Postgres when deployed.
 */
export const hostShortLinks = <P, EP, RP, EI, RI>(
  platform: Layer.Layer<P, EP, RP>,
  index: Layer.Layer<LinkIndex, EI, RI>,
) =>
  Layer.mergeAll(InternalApi.layerClientInProcess, WorkspaceApi.layerClientInProcess).pipe(
    Layer.provideMerge(SessionLive),
    Layer.provideMerge(ShortLinks.layer(ShortLinksHandlers)),
    Layer.provide(Layer.mergeAll(platform, index)),
  );

/** The model in memory, with its index in memory: what the tests run. */
export const ShortLinksInMemory = hostShortLinks(Domain.InMemory, MemoryLinkIndex);

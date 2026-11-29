import * as Domain from "@alchemy.run/domain";
import { Activity, ActivityHandlers } from "peal-activity/Activity.model";
import { ActivityApi } from "peal-activity/ActivityApi.api";
import { ActivityInternalApi } from "peal-activity/ActivityInternalApi.api";
import { type ActivityIndex, MemoryActivityIndex } from "peal-activity/Log/ActivityIndex";
import { type LinkIndex, MemoryLinkIndex } from "peal-shortlinks/Clicks/LinkIndex";
import { ShortLinks, ShortLinksHandlers } from "peal-shortlinks/ShortLinks.model";
import { ShortLinksApi } from "peal-shortlinks/ShortLinksApi.api";
import { ShortLinksInternalApi } from "peal-shortlinks/ShortLinksInternalApi.api";
import * as Layer from "effect/Layer";
import { SessionLive } from "./Session.ts";

const shortLinksModel = ShortLinks.layer(ShortLinksHandlers);
const activityModel = Activity.layer(ActivityHandlers);

/** What serving a shortlinks Api needs: that model, hosted, and the session middleware. */
export type ShortLinksHosted = Layer.Success<typeof shortLinksModel> | Layer.Success<typeof SessionLive>;
/** What serving an activity Api needs: that model, hosted, and the session middleware. */
export type ActivityHosted = Layer.Success<typeof activityModel> | Layer.Success<typeof SessionLive>;

/**
 * Both models on one platform, kept apart. A model's Layer provides
 * `Model.Internals`, one service for whichever model is in scope: two
 * models merged into one context would leave every Api reading the last
 * one's. So each model is its own Layer, over the one platform and the
 * stores they share, and whatever serves an Api (its in-process client, its
 * Domain protocol, its staff routes, its MCP tools) is given only its own
 * model. `clients` are the long-lived in-process clients the server's own
 * code calls.
 */
export const hostPeal = <P, EP, RP, ES, RS>(
  platform: Layer.Layer<P, EP, RP>,
  stores: Layer.Layer<LinkIndex | ActivityIndex, ES, RS>,
) => {
  // One Layer value for both models: built once, so they share one platform.
  const shared = Layer.mergeAll(platform, stores);
  const shortLinks = SessionLive.pipe(Layer.provideMerge(shortLinksModel), Layer.provide(shared));
  const activity = SessionLive.pipe(Layer.provideMerge(activityModel), Layer.provide(shared));
  const clients = Layer.mergeAll(
    Layer.mergeAll(ShortLinksInternalApi.layerClientInProcess, ShortLinksApi.layerClientInProcess).pipe(
      Layer.provide(shortLinks),
    ),
    Layer.mergeAll(ActivityInternalApi.layerClientInProcess, ActivityApi.layerClientInProcess).pipe(
      Layer.provide(activity),
    ),
    SessionLive,
  );
  return { shortLinks, activity, clients };
};

/** Both indexes in memory. */
export const MemoryStores = Layer.mergeAll(MemoryLinkIndex, MemoryActivityIndex);

/** Everything in memory: what the tests and `bun run dev` run. A fresh pair of models each time it is called. */
export const pealInMemory = () => hostPeal(Domain.InMemory, MemoryStores);

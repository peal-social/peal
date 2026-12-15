import * as Schema from "effect/Schema";
import { Route } from "effect/ui";

/** Typed Effect UI route union for the Peal V2 control plane and zero-login agency links. */
export const AppRoute = Route.union({
  Ads: Route.make("/ads"),
  Analytics: Route.make("/analytics"),
  Calendar: Route.make("/calendar"),
  Compose: Route.make("/compose"),
  Connect: Route.make("/connect/:token", {
    params: { token: Schema.String },
  }),
  Index: Route.make("/"),
  Media: Route.make("/media"),
  NotFound: Route.make("/*"),
  Posts: Route.make("/posts"),
  Review: Route.make("/review/:token", {
    params: { token: Schema.String },
  }),
  Settings: Route.make("/settings"),
});

export type AppRoute = typeof AppRoute.Type;

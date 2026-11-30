import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** Links into the web app and the server, for emails. */
export class AppLinks extends Context.Service<
  AppLinks,
  {
    /** The web app's page at `path` (`/<workspace>/posts/<id>`), in the reader's language. */
    readonly page: (path: string, locale: "en" | "fr") => string;
    /** The server's route at `path` (`/api/…`), at the same origin: the web app forwards `/api/*`. */
    readonly api: (path: string) => string;
    /** Where the emails' pictures are served, without a slash at the end. */
    readonly assets: string;
  }
>()("Peal/Notifications/AppLinks") {}

/** The web app at `PUBLIC_URL`: English pages without a prefix, French ones under `/fr`. */
export const appLinksAt = (publicUrl: string) =>
  AppLinks.of({
    page: (path, locale) => new URL(locale === "en" ? path : `/${locale}${path}`, publicUrl).href,
    api: (path) => new URL(path, publicUrl).href,
    assets: new URL("/api/email-assets", publicUrl).href,
  });

/** {@link AppLinks} at `PUBLIC_URL`, the local entry's address by default, as sign-in's emails. */
export const AppLinksLive = Layer.effect(
  AppLinks,
  Effect.map(Config.String("PUBLIC_URL").pipe(Config.withDefault("http://localhost:8787")), appLinksAt),
);

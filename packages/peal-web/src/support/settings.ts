import { Config, Option } from "effect";
import { supportWebsiteId } from "peal-ui/lib/support/settings";

// The web app's support chat setting (`PEAL_CRISP_WEBSITE_ID`), read per
// request on the server: unset or blank turns the chat off; a value that
// is not a Crisp website id fails the request.

/**
 * Reads `PEAL_CRISP_WEBSITE_ID` from the process environment.
 * Returns `null` when unset or blank; throws if set to a malformed id.
 */
export const webSupportWebsiteIdConfig: Config.Config<string | null> = Config.String(
  "PEAL_CRISP_WEBSITE_ID",
).pipe(
  Config.option,
  Config.map(
    (raw) => supportWebsiteId(Option.getOrUndefined(raw), "PEAL_CRISP_WEBSITE_ID") ?? null,
  ),
);

/**
 * The website id offered to a signed-in person: `null` when support chat
 * is off or while staff act as someone.
 */
export const supportWebsiteIdFor = (
  websiteId: string | null,
  person: { readonly impersonatedBy: string | null },
): string | null => (websiteId === null || person.impersonatedBy !== null ? null : websiteId);

/**
 * Reads the SSR-rendered website id from `<peal-support>` in the browser
 * so client-side session refetches keep the chat enabled without mutable
 * module state.
 */
export const browserSupportWebsiteId = (): string | null => {
  if (typeof globalThis.document === "undefined") {
    return null;
  }

  const raw = globalThis.document.querySelector("peal-support")?.getAttribute("data-website-id");

  return supportWebsiteId(raw ?? undefined, "PEAL_CRISP_WEBSITE_ID") ?? null;
};

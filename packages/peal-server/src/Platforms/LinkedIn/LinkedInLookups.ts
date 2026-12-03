import { findOrganizationsByVanityName } from "@distilled.cloud/linkedin/linkedin";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Answer, Ask } from "peal-domain-publishing/Lookup/Ask";
import type { ReadRefusal } from "../Adapter.ts";
import type { Grant } from "../Adapter.ts";
import { unanswered } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { answerAs } from "../SdkHttp.ts";
import { type Failed, onLinkedIn, tokenRefused } from "./LinkedInApi.ts";
import type { LinkedInSettings } from "./LinkedInSettings.ts";

// The `linkedinOrganizations` lookup: a company page by the name in its
// address (`vanityName`), for a post that names it (`mentions`: its full
// name and its URN). Made with the account's token, through the gate
// (`PlatformCalls.withToken`), by whatever serves the channel lookups.
// From the old server's `linkedin-lookups.ts`.

/** A page a post may name: its full name, exactly as LinkedIn links it, and its URN. */
export interface FoundPage {
  readonly name: string;
  readonly urn: string;
}

// What the lookup reads of LinkedIn's answer (`answerAs`).
const Organizations = Schema.Struct({
  elements: Schema.Struct({
    id: Schema.optional(Schema.Number),
    localizedName: Schema.optional(Schema.String),
  }).pipe(Schema.Array, Schema.optional),
});

export const linkedinLookups = (settings: LinkedInSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    /** What a lookup's failure means: no page for a 404 or an answer in another shape. */
    const refused = (failed: Failed): Effect.Effect<null, ReadRefusal> => {
      if (failed._tag === "NoAnswer") return Effect.fail(unanswered(failed.noAnswer));
      if (failed._tag === "Unreadable") return Effect.succeed(null);
      if (tokenRefused(failed)) return Effect.fail(TokenRefused.make());
      if (failed.status === 429)
        return Effect.fail(RateLimited.make({ code: null, retryAfterMillis: null }));
      if (failed.status === 404) return Effect.succeed(null);
      return Effect.fail(Unavailable.make({ code: `http${failed.status}` }));
    };
    /** The page whose address ends in `vanityName`; none when LinkedIn has none. */
    const organization = (
      grant: Grant,
      vanityName: string,
    ): Effect.Effect<FoundPage | null, ReadRefusal> =>
      findOrganizationsByVanityName({ vanityName: vanityName.trim() }).pipe(
        answerAs(Organizations),
        onLinkedIn(http, settings, grant.secret.accessToken),
        Effect.map(({ elements }): FoundPage | null => {
          const [first] = elements ?? [];
          const name = first?.localizedName?.trim() ?? "";
          return first?.id === undefined || name === ""
            ? null
            : { name, urn: `urn:li:organization:${first.id}` };
        }),
        Effect.catch(refused),
      );
    return { organization };
  });

/** A page's URN: only a page's account names other pages in a post. */
const pageUrn = /^urn:li:organization:\d+$/u;

/**
 * LinkedIn's answer to the composer's lookups (publishing's `Lookups`,
 * through the gate): the page whose address holds the name asked, none or
 * one, on a page's account only, since a profile's post names no page.
 * Any other ask, or a profile's, is not answered (`undefined`).
 */
export const linkedinLookup = (settings: LinkedInSettings) =>
  Effect.gen(function* () {
    const { organization } = yield* linkedinLookups(settings);
    return (grant: Grant, ask: Ask): Effect.Effect<Answer | undefined, ReadRefusal> =>
      ask._tag !== "LinkedInOrganizations" || !pageUrn.test(grant.secret.account?.id ?? "")
        ? Effect.succeed(undefined)
        : organization(grant, ask.vanityName).pipe(
            Effect.map((found): Answer => ({
              _tag: "LinkedInOrganizations",
              organizations:
                found === null
                  ? []
                  : [{ name: found.name, urn: found.urn, vanityName: ask.vanityName.trim() }],
            })),
          );
  });

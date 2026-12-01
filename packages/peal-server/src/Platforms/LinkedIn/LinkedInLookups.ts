import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Answer, Ask } from "peal-domain-publishing/Lookup/Ask";
import type { ReadRefusal } from "../Adapter.ts";
import { bodyAs, unanswered } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import type { Grant } from "../Adapter.ts";
import { isLinkedInError, linkedinRest } from "./LinkedInRest.ts";
import type { LinkedInSettings } from "./LinkedInSettings.ts";

// The `linkedinOrganizations` lookup: a company page by the name in its
// address (`vanityName`), for a post that names it (`mentions`: its full
// name and its URN). Made with the account's token, through the gate
// (`PlatformCalls.withToken`), by whatever serves the channel lookups.
// From the old server's `linkedin-lookups.ts`.

const Found = Schema.Struct({
  elements: Schema.Array(Schema.Struct({ id: Schema.Number, localizedName: Schema.optional(Schema.String) })),
});

/** A page a post may name: its full name, exactly as LinkedIn links it, and its URN. */
export interface FoundPage {
  readonly name: string;
  readonly urn: string;
}

export const linkedinLookups = (settings: LinkedInSettings) =>
  Effect.gen(function* () {
    const rest = linkedinRest(yield* PlatformHttp, settings);
    /** The page whose address ends in `vanityName`; none when LinkedIn has none. */
    const organization = (grant: Grant, vanityName: string): Effect.Effect<FoundPage | null, ReadRefusal> =>
      Effect.gen(function* () {
        const answer = yield* rest
          .get(grant.secret.accessToken, "/rest/organizations", `q=vanityName&vanityName=${encodeURIComponent(vanityName.trim())}`)
          .pipe(Effect.mapError(unanswered));
        if (answer.status === 401 && isLinkedInError(answer)) return yield* new TokenRefused();
        if (answer.status === 429) return yield* new RateLimited({ code: null, retryAfterMillis: null });
        if (answer.status === 404) return null;
        if (answer.status !== 200) return yield* new Unavailable({ code: `http${answer.status}` });
        const [first] = Option.getOrElse(Option.map(bodyAs(Found)(answer), ({ elements }) => elements), () => []);
        const name = first?.localizedName?.trim() ?? "";
        return first === undefined || name === "" ? null : { name, urn: `urn:li:organization:${first.id}` };
      });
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
            Effect.map(
              (found): Answer => ({
                _tag: "LinkedInOrganizations",
                organizations: found === null ? [] : [{ name: found.name, urn: found.urn, vanityName: ask.vanityName.trim() }],
              }),
            ),
          );
  });

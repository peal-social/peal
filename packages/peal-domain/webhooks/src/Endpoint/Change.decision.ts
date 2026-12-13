import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { manageWebhooks } from "../Permissions.ts";
import { listingOf, registeredIn, Endpoint } from "./Endpoint.aggregate.ts";
import { EndpointListed } from "./EndpointListed.event.ts";
import { areAllowed, type HeaderChange, type Headers } from "./Headers.ts";
import { HeadersRefused } from "./HeadersRefused.rejection.ts";
import { InvalidUrl } from "./InvalidUrl.rejection.ts";
import { once, typesOnce, type Listing, type Status } from "./Listing.ts";
import { Roster } from "./Roster.aggregate.ts";
import { EndpointUpdated, HeaderValuesRequired, UpdateEndpoint } from "./UpdateEndpoint.command.ts";
import { originOf, parseUrl, type Url } from "./Url.ts";

/**
 * Change an endpoint and its line on the roster together. The rules of a
 * change:
 *
 * - The status changes only when `enabled` is given: an endpoint Peal
 *   disabled stays disabled through an unrelated edit, and one already
 *   disabled stays disabled for the reason it was.
 * - Enabling a disabled endpoint forgets its failures (`failingSince`).
 * - Headers, given, replace the whole list. A header kept without a new
 *   value must be one the endpoint has, whatever its case. When the
 *   address moves to another origin and the endpoint has headers, every
 *   header must come with a new value, or the list be emptied. The set
 *   must be sealed for the origin the address has once changed, and hold
 *   every header kept (`copied`): otherwise every value is asked again.
 */
export class Change extends Domain.Decision(UpdateEndpoint, {
  reads: { endpoint: Endpoint, roster: Roster },
  keyOf: (cmd) => ({ endpoint: cmd.endpointId, roster: cmd.workspaceId }),
  decide: Effect.fn(function* ({ endpoint, roster }, cmd, { now }) {
    yield* memberWith(manageWebhooks, cmd.workspaceId);
    const current = registeredIn(endpoint.state, cmd.endpointId, cmd.workspaceId);
    if (current._tag !== "Registered") return yield* current;

    let url: Url = current.listing.url;
    if (cmd.url !== undefined) {
      const parsed = parseUrl(cmd.url);
      if (parsed._tag === "Refused") return yield* InvalidUrl.make({ problem: parsed.problem });
      url = parsed.url;
    }
    const origin = originOf(url);
    const moved = origin !== originOf(current.listing.url);

    let headers: Headers | null = current.headers;
    if (cmd.headers === undefined) {
      if (moved && current.headers !== null) return yield* HeaderValuesRequired.make();
    } else {
      const names = cmd.headers.headers.map((header: typeof HeaderChange.Type) => header.name);
      if (!areAllowed(names) || names.length > 0 !== (cmd.headers.setId !== null))
        return yield* HeadersRefused.make();
      const had = (current.headers?.names ?? []).map((name) => name.toLowerCase());
      const kept = cmd.headers.headers.filter((header: typeof HeaderChange.Type) => !header.given);
      if (kept.some((header: typeof HeaderChange.Type) => !had.includes(header.name.toLowerCase())))
        return yield* HeadersRefused.make();
      if (moved && kept.length > 0) return yield* HeaderValuesRequired.make();
      // A set sealed for another origin than the address now has (the address changed meanwhile) opens nowhere.
      if (cmd.headers.setId !== null && cmd.headers.origin !== origin)
        return yield* HeaderValuesRequired.make();
      // A kept header the issuer could not copy is not in the set.
      const copied = cmd.headers.copied.map((name: string) => name.toLowerCase());
      if (
        kept.some((header: typeof HeaderChange.Type) => !copied.includes(header.name.toLowerCase()))
      ) {
        return yield* HeaderValuesRequired.make();
      }
      headers = cmd.headers.setId === null ? null : { setId: cmd.headers.setId, names, origin };
    }

    const was = current.listing.status;
    let status: Status = was;
    if (cmd.enabled !== undefined) {
      if (cmd.enabled) {
        status = { _tag: "Enabled" };
      } else if (was._tag !== "Disabled") {
        status = { _tag: "Disabled", reason: "manual", at: now };
      }
    }
    const listing: Listing = {
      ...current.listing,
      url,
      description: cmd.description ?? current.listing.description,
      eventTypes:
        cmd.eventTypes === undefined ? current.listing.eventTypes : typesOnce(cmd.eventTypes),
      socialAccountIds:
        cmd.socialAccountIds === undefined
          ? current.listing.socialAccountIds
          : once(cmd.socialAccountIds),
      headerNames: headers?.names ?? [],
      status,
      updatedAt: now,
    };
    const enabledAgain = was._tag === "Disabled" && status._tag === "Enabled";
    return [
      endpoint.record(
        EndpointUpdated.make({
          listing,
          headers,
          failingSince: enabledAgain ? null : current.failingSince,
        }),
      ),
      roster.record(EndpointListed.make({ endpointId: cmd.endpointId, listing })),
    ];
  }),
  reply: ({ endpoint }) => ({ endpoint: listingOf(endpoint) }),
}) {}

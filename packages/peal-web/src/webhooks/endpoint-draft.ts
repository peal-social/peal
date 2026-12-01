import { Option } from "effect";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";

import type { Endpoint } from "#webhooks/atoms.ts";
import type { HeadersChange, NewEndpoint } from "#webhooks/issue.ts";

/** The longest value a header takes in the form. */
export const maxHeaderValueLength = 1024;

/**
 * A header in an endpoint's form: one the endpoint has (`saved`), whose
 * value is never shown and kept unless typed again, or one being added.
 */
export interface HeaderRow {
  readonly name: string;
  readonly saved: boolean;
  /** Typed in this form; empty for a saved one that keeps its value. */
  readonly value: string;
}

/** An endpoint as its form holds it, while a member writes it. */
export interface EndpointDraft {
  /** The social accounts it hears about; none for every one. */
  readonly socialAccountIds: ReadonlySet<string>;
  readonly description: string;
  readonly enabled: boolean;
  readonly eventTypes: ReadonlySet<SubscribableType>;
  /** Its headers, as the form lists them. */
  readonly headers: readonly HeaderRow[];
  /** The names of the headers it has, to tell whether they changed. */
  readonly savedHeaderNames: readonly string[];
  /** The address it has, whose origin its saved values go to; "" if new. */
  readonly savedUrl: string;
  readonly url: string;
}

/** A new endpoint's form: on, with nothing chosen yet. */
export const emptyDraft: EndpointDraft = {
  description: "",
  enabled: true,
  eventTypes: new Set(),
  headers: [],
  savedHeaderNames: [],
  savedUrl: "",
  socialAccountIds: new Set(),
  url: "",
};

/** The form of an endpoint the workspace has. */
export const draftOf = (endpoint: Endpoint): EndpointDraft => ({
  description: endpoint.description,
  enabled: endpoint.status._tag === "Enabled",
  eventTypes: new Set(endpoint.eventTypes),
  headers: endpoint.headerNames.map((name) => ({
    name,
    saved: true,
    value: "",
  })),
  savedHeaderNames: endpoint.headerNames,
  savedUrl: endpoint.url,
  socialAccountIds: new Set(endpoint.socialAccountIds),
  url: endpoint.url,
});

/** The draft with one social account listened to, or left out. */
export const withAccount = (
  draft: EndpointDraft,
  socialAccountId: string,
  chosen: boolean
): EndpointDraft => {
  const socialAccountIds = new Set(draft.socialAccountIds);

  if (chosen) {
    socialAccountIds.add(socialAccountId);
  } else {
    socialAccountIds.delete(socialAccountId);
  }

  return { ...draft, socialAccountIds };
};

/**
 * The accounts a draft hears that are not among those the form offers, as
 * an account disconnected since: shown apart, so a member can take them
 * off, as each save sends them back otherwise.
 */
export const goneAccountIds = (
  draft: EndpointDraft,
  accounts: readonly { readonly id: string }[]
): string[] => {
  const offered = new Set(accounts.map(({ id }) => id));

  return [...draft.socialAccountIds].filter((id) => !offered.has(id));
};

/** The draft with a header row more, empty, for a new header. */
export const withNewHeader = (draft: EndpointDraft): EndpointDraft => ({
  ...draft,
  headers: [...draft.headers, { name: "", saved: false, value: "" }],
});

/** The draft with what was typed in one header row. */
export const withHeader = (
  draft: EndpointDraft,
  index: number,
  typed: { readonly name?: string; readonly value?: string }
): EndpointDraft => ({
  ...draft,
  headers: draft.headers.map((row, at) =>
    at === index
      ? {
          name: row.saved ? row.name : (typed.name ?? row.name),
          saved: row.saved,
          value: typed.value ?? row.value,
        }
      : row
  ),
});

/** The draft without one header row. */
export const withoutHeader = (
  draft: EndpointDraft,
  index: number
): EndpointDraft => ({
  ...draft,
  headers: draft.headers.filter((_row, at) => at !== index),
});

// The rows that say something: an empty new row is no header.
const filledRows = (draft: EndpointDraft) =>
  draft.headers
    .map((row) => ({ ...row, name: row.name.trim() }))
    .filter((row) => row.saved || row.name !== "" || row.value !== "");

// A new endpoint's headers, once each row has a name and a value.
const newHeadersOf = (
  draft: EndpointDraft
): Option.Option<readonly { name: string; value: string }[]> => {
  const rows = filledRows(draft);

  return rows.every(({ name, value }) => name !== "" && value !== "")
    ? Option.some(rows.map(({ name, value }) => ({ name, value })))
    : Option.none();
};

// An address's origin (scheme, host and port), if it is a URL.
const originOf = (url: string): Option.Option<string> =>
  URL.canParse(url) ? Option.some(new URL(url).origin) : Option.none();

/**
 * Whether the draft moves a saved endpoint that has headers to another
 * origin: their values are sent only to the origin they were given for,
 * so each must be typed again, or the header removed.
 */
export const headersNeedValues = (draft: EndpointDraft): boolean => {
  const saved = originOf(draft.savedUrl);
  const typed = originOf(draft.url.trim());

  return (
    draft.savedHeaderNames.length > 0 &&
    Option.isSome(saved) &&
    Option.isSome(typed) &&
    saved.value !== typed.value
  );
};

// A change's headers: none while the form lists what the endpoint has,
// untouched; the whole list otherwise, a saved row without a new value
// keeping its own (null). A new row needs a name and a value, and so does
// a saved one once the address moves to another origin.
const changedHeadersOf = (
  draft: EndpointDraft
): Option.Option<
  Option.Option<readonly { name: string; value: string | null }[]>
> => {
  const rows = filledRows(draft);
  const moving = headersNeedValues(draft);

  if (
    rows.some(
      ({ name, saved, value }) =>
        (!saved && name === "") || ((moving || !saved) && value === "")
    )
  ) {
    return Option.none();
  }

  const untouched =
    rows.length === draft.savedHeaderNames.length &&
    rows.every(
      ({ name, saved, value }, index) =>
        saved && value === "" && draft.savedHeaderNames[index] === name
    );

  return Option.some(
    untouched
      ? Option.none()
      : Option.some(
          rows.map(({ name, value }) => ({
            name,
            value: value === "" ? null : value,
          }))
        )
  );
};

/** The draft with one event chosen, or left out. */
export const withType = (
  draft: EndpointDraft,
  type: SubscribableType,
  chosen: boolean
): EndpointDraft => {
  const eventTypes = new Set(draft.eventTypes);

  if (chosen) {
    eventTypes.add(type);
  } else {
    eventTypes.delete(type);
  }

  return { ...draft, eventTypes };
};

/** The draft with every event chosen, or none. */
export const withEveryType = (
  draft: EndpointDraft,
  chosen: boolean
): EndpointDraft => ({
  ...draft,
  eventTypes: new Set(chosen ? SubscribableType.literals : []),
});

export const everyTypeChosen = (draft: EndpointDraft): boolean =>
  SubscribableType.literals.every((type) => draft.eventTypes.has(type));

// What a draft says once it can be sent: an address, and one event at
// least, in the catalogue's order.
const written = (draft: EndpointDraft) => {
  const url = draft.url.trim();

  const [first, ...rest] = SubscribableType.literals.filter((type) =>
    draft.eventTypes.has(type)
  );

  return url === "" || first === undefined
    ? Option.none()
    : Option.some({
        description: draft.description.trim(),
        eventTypes: [first, ...rest] as const,
        url,
      });
};

/**
 * The endpoint to create, once the draft has an address, an event, and a
 * name and a value for each header it lists.
 */
export const newEndpointOf = (
  draft: EndpointDraft
): Option.Option<NewEndpoint> =>
  Option.all([written(draft), newHeadersOf(draft)]).pipe(
    Option.map(([fields, headers]): NewEndpoint => {
      const socialAccountIds = [...draft.socialAccountIds];
      const made: NewEndpoint = { ...fields, enabled: draft.enabled };

      const listening: NewEndpoint =
        socialAccountIds.length > 0 ? { ...made, socialAccountIds } : made;

      return headers.length > 0 ? { ...listening, headers } : listening;
    })
  );

/** What to save of an endpoint's form, and whether its headers change. */
export type EndpointChange =
  | {
      readonly _tag: "Plain";
      readonly change: {
        readonly url: string;
        readonly description: string;
        readonly eventTypes: readonly [SubscribableType, ...SubscribableType[]];
        readonly socialAccountIds: readonly string[];
      };
    }
  | { readonly _tag: "WithHeaders"; readonly change: HeadersChange };

/**
 * What to save of an endpoint's form: its address, description, events and
 * accounts, an empty list hearing every account again, and its headers
 * when a row changed, through the route that seals them. Whether it is on
 * changes on its own.
 */
export const changeOf = (draft: EndpointDraft): Option.Option<EndpointChange> =>
  Option.all([written(draft), changedHeadersOf(draft)]).pipe(
    Option.map(([fields, headers]): EndpointChange => {
      const change = {
        ...fields,
        socialAccountIds: [...draft.socialAccountIds],
      };

      return Option.match(headers, {
        onNone: (): EndpointChange => ({ _tag: "Plain", change }),
        onSome: (given): EndpointChange => ({
          _tag: "WithHeaders",
          change: { ...change, headers: given },
        }),
      });
    })
  );

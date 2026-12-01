import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { Url } from "peal-domain-webhooks/Endpoint/Url";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";

import type { Endpoint } from "#webhooks/atoms.ts";
import {
  changeOf,
  draftOf,
  emptyDraft,
  everyTypeChosen,
  goneAccountIds,
  headersNeedValues,
  newEndpointOf,
  withAccount,
  withEveryType,
  withHeader,
  withNewHeader,
  withoutHeader,
  withType,
} from "#webhooks/endpoint-draft.ts";
import type { EndpointChange } from "#webhooks/endpoint-draft.ts";

const at = DateTime.makeUnsafe("2026-11-10T09:00:00Z");

const endpoint: Endpoint = {
  createdAt: at,
  description: "Synthetic receiver",
  endpointId: EndpointId.make("ep_synthetic_1"),
  eventTypes: ["post.published", "post.failed"],
  headerNames: [],
  socialAccountIds: [],
  status: { _tag: "Enabled" },
  updatedAt: at,
  url: Url.make("https://hooks.example.com/peal"),
};

// What a change sends, whichever way it goes.
const fieldsOf = (change: EndpointChange) => change.change;

// The headers a change sends through the route, or none.
const headersOf = (change: EndpointChange) =>
  change._tag === "WithHeaders" ? change.change.headers : null;

describe(newEndpointOf, () => {
  it("is nothing without an address or an event", () => {
    expect(newEndpointOf(emptyDraft)).toStrictEqual(Option.none());
    expect(
      newEndpointOf({ ...emptyDraft, url: "https://hooks.example.com/peal" })
    ).toStrictEqual(Option.none());
    expect(
      newEndpointOf(withType(emptyDraft, "media.ready", true))
    ).toStrictEqual(Option.none());
  });

  it("lists the chosen events in the catalogue's order, the address trimmed", () => {
    const draft = withType(
      withType(
        {
          ...emptyDraft,
          description: " For the studio ",
          url: " https://hooks.example.com/peal ",
        },
        "media.ready",
        true
      ),
      "post.failed",
      true
    );

    expect(newEndpointOf(draft)).toStrictEqual(
      Option.some({
        description: "For the studio",
        enabled: true,
        eventTypes: ["post.failed", "media.ready"],
        url: "https://hooks.example.com/peal",
      })
    );
  });
});

describe(withEveryType, () => {
  it("chooses every event, or none", () => {
    const all = withEveryType(emptyDraft, true);

    expect([...all.eventTypes].toSorted()).toStrictEqual(
      SubscribableType.literals.toSorted()
    );
    expect(everyTypeChosen(all)).toBeTruthy();
    expect(everyTypeChosen(withType(all, "media.ready", false))).toBeFalsy();
    expect(withEveryType(all, false).eventTypes.size).toBe(0);
  });
});

describe(changeOf, () => {
  it("starts from the endpoint as it is, through the model when no header changes", () => {
    expect(changeOf(draftOf(endpoint))).toStrictEqual(
      Option.some({
        _tag: "Plain",
        change: {
          description: "Synthetic receiver",
          eventTypes: ["post.published", "post.failed"],
          socialAccountIds: [],
          url: "https://hooks.example.com/peal",
        },
      })
    );
  });

  it("is nothing once no event is left", () => {
    expect(changeOf(withEveryType(draftOf(endpoint), false))).toStrictEqual(
      Option.none()
    );
  });

  it("starts a turned-off endpoint's form as off", () => {
    expect(
      draftOf({
        ...endpoint,
        status: { _tag: "Disabled", at, reason: "failing" },
      }).enabled
    ).toBeFalsy();
  });
});

describe("an endpoint's social accounts", () => {
  const account = "sa_synthetic_1";

  it("sends the accounts chosen, and none to hear every account", () => {
    const draft = withType(
      { ...emptyDraft, url: "https://hooks.example.com/peal" },
      "post.published",
      true
    );

    expect(
      Option.map(newEndpointOf(withAccount(draft, account, true)), (made) =>
        "socialAccountIds" in made ? made.socialAccountIds : []
      )
    ).toStrictEqual(Option.some([account]));
    expect(
      Option.map(newEndpointOf(draft), (made) => "socialAccountIds" in made)
    ).toStrictEqual(Option.some(false));
    expect(
      Option.map(
        changeOf(
          withAccount(
            withAccount(draftOf(endpoint), account, true),
            account,
            false
          )
        ),
        (change) => fieldsOf(change).socialAccountIds
      )
    ).toStrictEqual(Option.some([]));
  });

  it("names the accounts it hears that are no longer connected, which can be taken off", () => {
    const gone = "sa_synthetic_gone";

    const filtered = draftOf({
      ...endpoint,
      socialAccountIds: [
        SocialAccountId.make(account),
        SocialAccountId.make(gone),
      ],
    });

    const connected = [{ id: account, label: "@peal_example" }];

    expect(goneAccountIds(filtered, connected)).toStrictEqual([gone]);
    expect(
      Option.map(
        changeOf(withAccount(filtered, gone, false)),
        (change) => fieldsOf(change).socialAccountIds
      )
    ).toStrictEqual(Option.some([account]));
    expect(goneAccountIds(draftOf(endpoint), connected)).toStrictEqual([]);
  });
});

describe("an endpoint's headers", () => {
  const ready = withType(
    { ...emptyDraft, url: "https://hooks.example.com/peal" },
    "post.published",
    true
  );

  const saved = draftOf({ ...endpoint, headerNames: ["Authorization"] });

  it("sends a new endpoint's headers once each has a name and a value", () => {
    const typed = withHeader(withNewHeader(ready), 0, {
      name: "Authorization",
      value: "Bearer synthetic-token",
    });

    expect(
      Option.map(newEndpointOf(typed), (made) =>
        "headers" in made ? made.headers : []
      )
    ).toStrictEqual(
      Option.some([{ name: "Authorization", value: "Bearer synthetic-token" }])
    );
    // Half written: nothing to send yet.
    expect(
      newEndpointOf(withHeader(withNewHeader(ready), 0, { name: "X-Route" }))
    ).toStrictEqual(Option.none());
    // An empty row is no header.
    expect(
      Option.map(
        newEndpointOf(withNewHeader(ready)),
        (made) => "headers" in made
      )
    ).toStrictEqual(Option.some(false));
  });

  it("shows a saved header without its value, and sends none while nothing changed", () => {
    expect(saved.headers).toStrictEqual([
      { name: "Authorization", saved: true, value: "" },
    ]);
    expect(Option.map(changeOf(saved), headersOf)).toStrictEqual(
      Option.some(null)
    );
  });

  it("keeps a saved value unless it is typed again, and sends the whole list once one changes", () => {
    const added = withHeader(withNewHeader(saved), 1, {
      name: "X-Route",
      value: "synthetic-route",
    });

    expect(Option.map(changeOf(added), headersOf)).toStrictEqual(
      Option.some([
        { name: "Authorization", value: null },
        { name: "X-Route", value: "synthetic-route" },
      ])
    );
    expect(
      Option.map(
        changeOf(withHeader(saved, 0, { value: "Bearer synthetic-new" })),
        headersOf
      )
    ).toStrictEqual(
      Option.some([{ name: "Authorization", value: "Bearer synthetic-new" }])
    );
    expect(
      Option.map(changeOf(withoutHeader(saved, 0)), headersOf)
    ).toStrictEqual(Option.some([]));
  });

  it("asks every saved value again once the address moves to another origin", () => {
    const moved = { ...saved, url: "https://elsewhere.example.com/peal" };

    expect(headersNeedValues(moved)).toBeTruthy();
    // Not sent while a saved value is not typed again.
    expect(changeOf(moved)).toStrictEqual(Option.none());
    expect(
      Option.map(
        changeOf(withHeader(moved, 0, { value: "Bearer synthetic-moved" })),
        headersOf
      )
    ).toStrictEqual(
      Option.some([{ name: "Authorization", value: "Bearer synthetic-moved" }])
    );
    expect(
      Option.map(changeOf(withoutHeader(moved, 0)), headersOf)
    ).toStrictEqual(Option.some([]));
  });

  it("keeps saved values on another path of the same origin", () => {
    const samePlace = { ...saved, url: "https://hooks.example.com/other" };

    expect(headersNeedValues(saved)).toBeFalsy();
    expect(headersNeedValues(samePlace)).toBeFalsy();
    expect(Option.map(changeOf(samePlace), headersOf)).toStrictEqual(
      Option.some(null)
    );
  });
});

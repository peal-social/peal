import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import {
  CreateEndpoint,
  EndpointCreated,
  EndpointTaken,
  TooManyEndpoints,
} from "../src/Endpoint/CreateEndpoint.command.ts";
import {
  DeleteEndpoint,
  EndpointDeleted,
  EndpointUnlisted,
} from "../src/Endpoint/DeleteEndpoint.command.ts";
import { EndpointId } from "../src/Endpoint/Endpoint.id.ts";
import { EndpointListed } from "../src/Endpoint/EndpointListed.event.ts";
import { EndpointNotFound } from "../src/Endpoint/EndpointNotFound.rejection.ts";
import { Endpoints } from "../src/Endpoint/Endpoints.view.ts";
import { HeaderSetId } from "../src/Endpoint/Headers.ts";
import { HeadersRefused } from "../src/Endpoint/HeadersRefused.rejection.ts";
import { InvalidUrl } from "../src/Endpoint/InvalidUrl.rejection.ts";
import { ReadHoldings } from "../src/Endpoint/ReadHoldings.command.ts";
import { EndpointDisabled, EndpointFailing } from "../src/Endpoint/ReportAttempt.command.ts";
import { RotateSecret, SecretRotated } from "../src/Endpoint/RotateSecret.command.ts";
import {
  EndpointUpdated,
  HeaderValuesRequired,
  UpdateEndpoint,
} from "../src/Endpoint/UpdateEndpoint.command.ts";
import { Url } from "../src/Endpoint/Url.ts";
import { Secrets } from "../src/Secrets.external.ts";
import {
  as,
  at,
  bluesky,
  endpoint1,
  ep1,
  ep2,
  headers1,
  listing,
  manager,
  mastodon,
  reader,
  registered,
  roster,
  secret1,
  secret2,
  secret3,
  story,
  t0,
  otherWs,
  ws,
} from "./fixtures.ts";

const create = (overrides: Partial<ConstructorParameters<typeof CreateEndpoint>[0]> = {}) =>
  CreateEndpoint.make({
    endpointId: ep1,
    workspaceId: ws,
    url: "https://receiver.example/hooks?token=synthetic#ignored",
    description: "Synthetic receiver",
    eventTypes: ["post.failed", "post.published", "post.failed"],
    socialAccountIds: [mastodon, mastodon],
    enabled: true,
    secretId: secret1,
    headers: null,
    ...overrides,
  });

describe("registering an endpoint", () => {
  it.effect(
    "an endpoint is created and listed, its address without fragment, each type and social account once",
    () =>
      story(
        Story.clock(t0),
        as(manager),
        Story.when(create()),
        Story.then(
          endpoint1,
          EndpointCreated.make({
            workspaceId: ws,
            listing: listing({ socialAccountIds: [mastodon] }),
            secret: { current: secret1, previous: null },
            headers: null,
          }),
        ),
        Story.then(
          roster,
          EndpointListed.make({
            endpointId: ep1,
            listing: listing({ socialAccountIds: [mastodon] }),
          }),
        ),
        Story.replied({ endpoint: listing({ socialAccountIds: [mastodon] }) }),
        as(reader),
        Story.view(Endpoints, ws, {
          endpoints: { [ep1]: listing({ socialAccountIds: [mastodon] }) },
        }),
      ),
  );

  it.effect("an endpoint created disabled is disabled by a member", () =>
    story(
      Story.clock(t0),
      as(manager),
      Story.when(create({ enabled: false, socialAccountIds: [] })),
      Story.then(
        endpoint1,
        EndpointCreated.make({
          workspaceId: ws,
          listing: listing({ status: { _tag: "Disabled", reason: "manual", at: at(t0) } }),
          secret: { current: secret1, previous: null },
          headers: null,
        }),
      ),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({ status: { _tag: "Disabled", reason: "manual", at: at(t0) } }),
        }),
      ),
    ),
  );

  it.effect("its headers are kept by name, with the origin their values were sealed for", () =>
    story(
      Story.clock(t0),
      as(manager),
      Story.when(
        create({ socialAccountIds: [], headers: { setId: headers1, names: ["X-Gateway-Token"] } }),
      ),
      Story.then(
        endpoint1,
        EndpointCreated.make({
          workspaceId: ws,
          listing: listing({ headerNames: ["X-Gateway-Token"] }),
          secret: { current: secret1, previous: null },
          headers: {
            setId: headers1,
            names: ["X-Gateway-Token"],
            origin: "https://receiver.example",
          },
        }),
      ),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({ headerNames: ["X-Gateway-Token"] }),
        }),
      ),
    ),
  );

  for (const [url, problem] of [
    ["not a url", "malformed"],
    ["http://receiver.example/hooks", "notHttps"],
    ["https://receiver.example:8443/hooks", "notHttps"],
    ["https://user:synthetic@receiver.example/hooks", "credentials"],
    [`https://receiver.example/${"a".repeat(2048)}`, "tooLong"],
  ] as const) {
    it.effect(`an address refused as ${problem}: ${url.slice(0, 40)}`, () =>
      story(as(manager), Story.when(create({ url })), Story.rejected(InvalidUrl.make({ problem }))),
    );
  }

  for (const names of [
    ["Host"],
    ["Content-Language"],
    ["Webhook-Id"],
    ["x-a", "X-A"],
    ["bad name"],
    ["a", "b", "c", "d", "e", "f"],
    [],
  ]) {
    it.effect(`headers refused: ${JSON.stringify(names)}`, () =>
      story(
        as(manager),
        Story.when(create({ headers: { setId: headers1, names } })),
        Story.rejected(HeadersRefused.make()),
      ),
    );
  }

  it.effect("a workspace has ten endpoints at most", () =>
    story(
      ...Array.from({ length: 10 }, (_, i) =>
        Story.given(
          roster,
          EndpointListed.make({
            endpointId: EndpointId.make(`ep-${i + 10}`),
            listing: listing({ endpointId: EndpointId.make(`ep-${i + 10}`) }),
          }),
        ),
      ),
      as(manager),
      Story.when(create()),
      Story.rejected(TooManyEndpoints.make({ allowed: 10 })),
    ),
  );

  it.effect("an id another endpoint has is refused", () =>
    story(
      ...registered(),
      as(manager),
      Story.when(create()),
      Story.rejected(EndpointTaken.make({ deleted: false })),
    ),
  );

  it.effect("the id of an endpoint deleted since is still refused, and says so", () =>
    story(
      ...registered(),
      Story.given(endpoint1, EndpointDeleted.make({ workspaceId: ws })),
      as(manager),
      Story.when(create()),
      Story.rejected(EndpointTaken.make({ deleted: true })),
    ),
  );

  it.effect("a member who only reads webhooks cannot create one", () =>
    story(
      as(reader),
      Story.when(create()),
      Story.rejected(MissingPermission.make({ permission: "webhooks:manage" })),
    ),
  );

  it.effect("a member of another workspace cannot create one here", () =>
    story(
      as(manager, "ws-2"),
      Story.when(create()),
      Story.rejected(MissingPermission.make({ permission: "webhooks:manage" })),
    ),
  );
});

describe("changing an endpoint", () => {
  const later = "2026-12-01T09:00:00.000Z";

  it.effect("what is left out stays", () =>
    story(
      ...registered(),
      Story.clock(later),
      as(manager),
      Story.when(
        UpdateEndpoint.make({
          endpointId: ep1,
          workspaceId: ws,
          description: "Renamed",
          socialAccountIds: [bluesky],
        }),
      ),
      Story.then(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({
            description: "Renamed",
            socialAccountIds: [bluesky],
            updatedAt: at(later),
          }),
          headers: null,
          failingSince: null,
        }),
      ),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({
            description: "Renamed",
            socialAccountIds: [bluesky],
            updatedAt: at(later),
          }),
        }),
      ),
      Story.replied({
        endpoint: listing({
          description: "Renamed",
          socialAccountIds: [bluesky],
          updatedAt: at(later),
        }),
      }),
    ),
  );

  it.effect("an unrelated edit never enables an endpoint Peal disabled", () => {
    const disabled = {
      _tag: "Disabled" as const,
      reason: "failing" as const,
      at: at("2026-11-30T10:00:00.000Z"),
    };
    return story(
      ...registered(),
      Story.given(endpoint1, EndpointFailing.make({ since: at(t0) })),
      Story.given(
        endpoint1,
        EndpointDisabled.make({ workspaceId: ws, reason: "failing", at: disabled.at }),
      ),
      Story.clock(later),
      as(manager),
      Story.when(UpdateEndpoint.make({ endpointId: ep1, workspaceId: ws, description: "Renamed" })),
      Story.then(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({ description: "Renamed", status: disabled, updatedAt: at(later) }),
          headers: null,
          failingSince: at(t0),
        }),
      ),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({ description: "Renamed", status: disabled, updatedAt: at(later) }),
        }),
      ),
    );
  });

  it.effect("enabling it again forgets the failures that disabled it", () =>
    story(
      ...registered(),
      Story.given(endpoint1, EndpointFailing.make({ since: at(t0) })),
      Story.given(
        endpoint1,
        EndpointDisabled.make({ workspaceId: ws, reason: "gone", at: at(t0) }),
      ),
      Story.clock(later),
      as(manager),
      Story.when(UpdateEndpoint.make({ endpointId: ep1, workspaceId: ws, enabled: true })),
      Story.then(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({ updatedAt: at(later) }),
          headers: null,
          failingSince: null,
        }),
      ),
      Story.then(
        roster,
        EndpointListed.make({ endpointId: ep1, listing: listing({ updatedAt: at(later) }) }),
      ),
    ),
  );

  it.effect("disabling it by hand", () =>
    story(
      ...registered(),
      Story.clock(later),
      as(manager),
      Story.when(UpdateEndpoint.make({ endpointId: ep1, workspaceId: ws, enabled: false })),
      Story.then(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({
            status: { _tag: "Disabled", reason: "manual", at: at(later) },
            updatedAt: at(later),
          }),
          headers: null,
          failingSince: null,
        }),
      ),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({
            status: { _tag: "Disabled", reason: "manual", at: at(later) },
            updatedAt: at(later),
          }),
        }),
      ),
    ),
  );

  const withHeader = registered(listing({ headerNames: ["X-Gateway-Token"] }), {
    setId: headers1,
    names: ["X-Gateway-Token"],
    origin: "https://receiver.example",
  });
  const headers2 = HeaderSetId.make("headers-2");
  const here = "https://receiver.example";
  const there = "https://other.example";
  const keep = (
    overrides: { readonly origin?: string; readonly copied?: ReadonlyArray<string> } = {},
  ) =>
    UpdateEndpoint.make({
      endpointId: ep1,
      workspaceId: ws,
      headers: {
        setId: headers2,
        origin: overrides.origin ?? here,
        headers: [{ name: "X-Gateway-Token", given: false }],
        copied: overrides.copied ?? ["X-Gateway-Token"],
      },
    });

  it.effect("a header kept whose value the issuer could not copy needs every value again", () =>
    story(
      ...withHeader,
      as(manager),
      Story.when(keep({ copied: [] })),
      Story.rejected(HeaderValuesRequired.make()),
    ),
  );

  it.effect("a set sealed for an origin the address no longer has needs every value again", () =>
    story(
      ...withHeader,
      as(manager),
      // A change of address went through while this change's values were sealed for the old one.
      Story.given(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({ url: Url.make("https://other.example/hooks"), headerNames: [] }),
          headers: null,
          failingSince: null,
        }),
      ),
      Story.when(
        UpdateEndpoint.make({
          endpointId: ep1,
          workspaceId: ws,
          headers: {
            setId: headers2,
            origin: here,
            headers: [{ name: "X-Token", given: true }],
            copied: [],
          },
        }),
      ),
      Story.rejected(HeaderValuesRequired.make()),
    ),
  );

  it.effect("a value not kept is judged after the caller and the endpoint", () =>
    story(
      ...withHeader,
      as(reader),
      Story.when(keep({ copied: [] })),
      Story.rejected(MissingPermission.make({ permission: "webhooks:manage" })),
    ),
  );

  it.effect("a value not kept, on an endpoint of another workspace, is not found", () =>
    story(
      ...withHeader,
      as(manager, "ws-2"),
      Story.when(
        UpdateEndpoint.make({
          endpointId: ep1,
          workspaceId: otherWs,
          headers: {
            setId: headers2,
            origin: here,
            headers: [{ name: "X-Gateway-Token", given: false }],
            copied: [],
          },
        }),
      ),
      Story.rejected(EndpointNotFound.make({ endpointId: ep1 })),
    ),
  );

  it.effect("what the endpoint holds is read from the aggregate, recording nothing", () =>
    story(
      ...withHeader,
      Story.given(
        endpoint1,
        SecretRotated.make({
          secret: {
            current: secret2,
            previous: { secretId: secret1, until: at("2026-12-02T09:00:00.000Z") },
          },
        }),
      ),
      Story.when(ReadHoldings.make({ endpointId: ep1 })),
      Story.replied({
        state: "Registered" as const,
        workspaceId: ws,
        secretIds: [secret2, secret1],
        setId: headers1,
        origin: here,
      }),
    ),
  );

  it.effect("an endpoint never created holds nothing", () =>
    story(
      Story.when(ReadHoldings.make({ endpointId: ep2 })),
      Story.replied({
        state: "Absent" as const,
        workspaceId: null,
        secretIds: [],
        setId: null,
        origin: null,
      }),
    ),
  );

  it.effect("a deleted endpoint holds nothing, and says whose it was", () =>
    story(
      ...withHeader,
      Story.given(endpoint1, EndpointDeleted.make({ workspaceId: ws })),
      Story.when(ReadHoldings.make({ endpointId: ep1 })),
      Story.replied({
        state: "Deleted" as const,
        workspaceId: ws,
        secretIds: [],
        setId: null,
        origin: null,
      }),
    ),
  );

  it.effect("a header kept without its value must be one the endpoint has", () =>
    story(
      ...withHeader,
      as(manager),
      Story.when(
        UpdateEndpoint.make({
          endpointId: ep1,
          workspaceId: ws,
          headers: {
            setId: headers2,
            origin: here,
            headers: [{ name: "X-Other", given: false }],
            copied: [],
          },
        }),
      ),
      Story.rejected(HeadersRefused.make()),
    ),
  );

  it.effect("a header is kept whatever the case of its name", () =>
    story(
      ...withHeader,
      Story.clock(later),
      as(manager),
      Story.when(
        UpdateEndpoint.make({
          endpointId: ep1,
          workspaceId: ws,
          headers: {
            setId: headers2,
            origin: here,
            headers: [{ name: "x-gateway-token", given: false }],
            copied: ["X-Gateway-Token"],
          },
        }),
      ),
      Story.then(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({ headerNames: ["x-gateway-token"], updatedAt: at(later) }),
          headers: {
            setId: headers2,
            names: ["x-gateway-token"],
            origin: "https://receiver.example",
          },
          failingSince: null,
        }),
      ),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({ headerNames: ["x-gateway-token"], updatedAt: at(later) }),
        }),
      ),
    ),
  );

  it.effect("moving to another origin needs every header's value again", () =>
    story(
      ...withHeader,
      as(manager),
      Story.when(
        UpdateEndpoint.make({
          endpointId: ep1,
          workspaceId: ws,
          url: "https://other.example/hooks",
        }),
      ),
      Story.rejected(HeaderValuesRequired.make()),
    ),
  );

  it.effect("moving to another origin with a header kept is refused too", () =>
    story(
      ...withHeader,
      as(manager),
      Story.when(
        UpdateEndpoint.make({
          endpointId: ep1,
          workspaceId: ws,
          url: "https://other.example/hooks",
          headers: {
            setId: headers2,
            origin: there,
            headers: [{ name: "X-Gateway-Token", given: false }],
            copied: [],
          },
        }),
      ),
      Story.rejected(HeaderValuesRequired.make()),
    ),
  );

  it.effect("moving to another origin with every value given, sealed for it", () =>
    story(
      ...withHeader,
      Story.clock(later),
      as(manager),
      Story.when(
        UpdateEndpoint.make({
          endpointId: ep1,
          workspaceId: ws,
          url: "https://other.example/hooks",
          headers: {
            setId: headers2,
            origin: there,
            headers: [{ name: "X-Gateway-Token", given: true }],
            copied: [],
          },
        }),
      ),
      Story.then(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({
            url: Url.make("https://other.example/hooks"),
            headerNames: ["X-Gateway-Token"],
            updatedAt: at(later),
          }),
          headers: { setId: headers2, names: ["X-Gateway-Token"], origin: "https://other.example" },
          failingSince: null,
        }),
      ),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({
            url: Url.make("https://other.example/hooks"),
            headerNames: ["X-Gateway-Token"],
            updatedAt: at(later),
          }),
        }),
      ),
    ),
  );

  it.effect("an address the model refuses", () =>
    story(
      ...registered(),
      as(manager),
      Story.when(
        UpdateEndpoint.make({ endpointId: ep1, workspaceId: ws, url: "ftp://receiver.example" }),
      ),
      Story.rejected(InvalidUrl.make({ problem: "notHttps" })),
    ),
  );

  it.effect("an endpoint of another workspace is not found", () =>
    story(
      ...registered(),
      as(manager, "ws-2"),
      Story.when(UpdateEndpoint.make({ endpointId: ep1, workspaceId: otherWs, description: "x" })),
      Story.rejected(EndpointNotFound.make({ endpointId: ep1 })),
    ),
  );

  it.effect("rotating the secret keeps the old one signing for a day", () =>
    story(
      ...registered(),
      Story.clock(later),
      as(manager),
      Story.when(RotateSecret.make({ endpointId: ep1, workspaceId: ws, secretId: secret2 })),
      Story.then(
        endpoint1,
        SecretRotated.make({
          secret: {
            current: secret2,
            previous: { secretId: secret1, until: at("2026-12-02T09:00:00.000Z") },
          },
        }),
      ),
      Story.replied({ endpoint: listing(), secretIds: [secret2, secret1] }),
    ),
  );

  it.effect("rotating the secret again within the day keeps both earlier secrets", () =>
    story(
      ...registered(),
      Story.clock(later),
      as(manager),
      Story.given(
        endpoint1,
        SecretRotated.make({
          secret: {
            current: secret2,
            previous: { secretId: secret1, until: at("2026-12-02T09:00:00.000Z") },
          },
        }),
      ),
      Story.when(RotateSecret.make({ endpointId: ep1, workspaceId: ws, secretId: secret3 })),
      Story.then(
        endpoint1,
        SecretRotated.make({
          secret: {
            current: secret3,
            previous: { secretId: secret2, until: at("2026-12-02T09:00:00.000Z") },
            earlier: [{ secretId: secret1, until: at("2026-12-02T09:00:00.000Z") }],
          },
        }),
      ),
      Story.replied({ endpoint: listing(), secretIds: [secret3, secret2, secret1] }),
    ),
  );

  it.effect("rotating a missing endpoint's secret", () =>
    story(
      as(manager),
      Story.when(RotateSecret.make({ endpointId: ep2, workspaceId: ws, secretId: secret2 })),
      Story.rejected(EndpointNotFound.make({ endpointId: ep2 })),
    ),
  );
});

describe("deleting an endpoint", () => {
  it.effect("it leaves the roster, and its secrets are discarded", () =>
    story(
      ...registered(),
      as(manager),
      Story.when(DeleteEndpoint.make({ endpointId: ep1, workspaceId: ws })),
      Story.then(endpoint1, EndpointDeleted.make({ workspaceId: ws })),
      Story.then(roster, EndpointUnlisted.make({ endpointId: ep1 })),
      Story.call(Secrets.discard, { endpointId: ep1 }),
      Story.succeed(Secrets.discard, {}),
      as(reader),
      Story.view(Endpoints, ws, { endpoints: {} }),
    ),
  );

  it.effect("a missing endpoint", () =>
    story(
      as(manager),
      Story.when(DeleteEndpoint.make({ endpointId: ep2, workspaceId: ws })),
      Story.rejected(EndpointNotFound.make({ endpointId: ep2 })),
    ),
  );

  it.effect("a reader cannot delete", () =>
    story(
      ...registered(),
      as(reader),
      Story.when(DeleteEndpoint.make({ endpointId: ep1, workspaceId: ws })),
      Story.rejected(MissingPermission.make({ permission: "webhooks:manage" })),
    ),
  );
});

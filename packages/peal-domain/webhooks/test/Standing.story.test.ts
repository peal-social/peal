import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { EndpointDeleted } from "../src/Endpoint/DeleteEndpoint.command.ts";
import { EndpointFailing, EndpointRecovered } from "../src/Endpoint/ReportAttempt.command.ts";
import { RotateSecret, SecretRotated } from "../src/Endpoint/RotateSecret.command.ts";
import { Standing, type StandingState } from "../src/Endpoint/Standing.view.ts";
import { EndpointUpdated } from "../src/Endpoint/UpdateEndpoint.command.ts";
import {
  as,
  at,
  endpoint1,
  ep1,
  listing,
  manager,
  registered,
  secret1,
  secret2,
  story,
  t0,
  ws,
} from "./fixtures.ts";

// Synthetic ids only.

const later = "2026-12-01T09:00:00.000Z";

const standing =
  (expected: {
    readonly failingSince: string | null;
    readonly previousSecretExpiresAt: string | null;
  }) =>
  (state: StandingState | null) => {
    const iso = (value: DateTime.Utc | null) => (value === null ? null : DateTime.formatIso(value));
    if (state === null) throw new Error("the endpoint's standing is missing");
    if (state.workspaceId !== ws) throw new Error(`workspace ${state.workspaceId}`);
    if (iso(state.failingSince) !== expected.failingSince)
      throw new Error(`failingSince ${iso(state.failingSince)}`);
    if (iso(state.previousSecretExpiresAt) !== expected.previousSecretExpiresAt) {
      throw new Error(`previousSecretExpiresAt ${iso(state.previousSecretExpiresAt)}`);
    }
  };

describe("an endpoint's standing", () => {
  it.effect("a new endpoint fails since nothing and was never rotated", () =>
    story(
      ...registered(),
      Story.view(
        Standing,
        endpoint1,
        standing({ failingSince: null, previousSecretExpiresAt: null }),
      ),
    ),
  );

  it.effect("says since when every attempt failed, and forgets it once one goes through", () =>
    story(
      ...registered(),
      Story.given(endpoint1, EndpointFailing.make({ since: at(t0) })),
      Story.view(
        Standing,
        endpoint1,
        standing({ failingSince: t0, previousSecretExpiresAt: null }),
      ),
      Story.given(endpoint1, EndpointRecovered.make()),
      Story.view(
        Standing,
        endpoint1,
        standing({ failingSince: null, previousSecretExpiresAt: null }),
      ),
    ),
  );

  it.effect("enabling it again forgets the failures", () =>
    story(
      ...registered(),
      Story.given(endpoint1, EndpointFailing.make({ since: at(t0) })),
      Story.given(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({ updatedAt: at(later) }),
          headers: null,
          failingSince: null,
        }),
      ),
      Story.view(
        Standing,
        endpoint1,
        standing({ failingSince: null, previousSecretExpiresAt: null }),
      ),
    ),
  );

  it.effect("after a rotation, says until when the previous secret still signs", () =>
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
      Story.view(
        Standing,
        endpoint1,
        standing({ failingSince: null, previousSecretExpiresAt: "2026-12-02T09:00:00.000Z" }),
      ),
    ),
  );

  it.effect("a deleted endpoint has none", () =>
    story(
      ...registered(),
      Story.given(endpoint1, EndpointDeleted.make({ workspaceId: ws })),
      Story.view(Standing, endpoint1, Story.none),
    ),
  );
});

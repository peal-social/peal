import { describe, expect, it } from "@effect/vitest";
import { Cause, Exit, Option } from "effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { DeliveryPending } from "peal-domain-webhooks/Delivery/ResendDelivery.command";
import { TooManyEndpoints } from "peal-domain-webhooks/Endpoint/CreateEndpoint.command";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { EndpointNotEnabled } from "peal-domain-webhooks/Endpoint/EndpointNotEnabled.rejection";
import { InvalidUrl } from "peal-domain-webhooks/Endpoint/InvalidUrl.rejection";
import { UrlNotDeliverable } from "peal-domain-webhooks/Reachable.middleware";

import { UnknownOutcome } from "#api/unknown-outcome.ts";
import { webhookErrorOf, webhookErrorOfRefusal } from "#webhooks/errors.ts";

const endpointId = EndpointId.make("ep_synthetic_1");

describe(webhookErrorOf, () => {
  it("is none for a call that worked", () => {
    expect(webhookErrorOf(Exit.succeed("done"))).toStrictEqual(Option.none());
  });

  it("keeps how many endpoints a workspace may have", () => {
    expect(
      webhookErrorOf(Exit.fail(new TooManyEndpoints({ allowed: 10 })))
    ).toStrictEqual(Option.some({ allowed: 10, key: "tooMany" }));
  });

  it("keeps why an address is refused, by the model's rules or the network's", () => {
    expect(
      webhookErrorOf(Exit.fail(new InvalidUrl({ problem: "notHttps" })))
    ).toStrictEqual(Option.some({ key: "urlRefused", reason: "notHttps" }));
    expect(
      webhookErrorOf(Exit.fail(new UrlNotDeliverable({ reason: "notPublic" })))
    ).toStrictEqual(Option.some({ key: "urlRefused", reason: "notPublic" }));
  });

  it.each([
    [new MissingPermission({ permission: "webhooks:manage" }), "forbidden"],
    [new EndpointNotEnabled({ endpointId }), "endpointDisabled"],
    [new UnknownOutcome({ commandId: "synthetic" }), "lost"],
    [{ _tag: "Unauthenticated" }, "unknown"],
  ])("explains %o as %s", (failure, key) => {
    expect(webhookErrorOf(Exit.fail(failure))).toStrictEqual(
      Option.some({ key })
    );
  });

  it("says a delivery still on its way cannot be sent again yet", () => {
    expect(
      Option.map(
        webhookErrorOf(
          Exit.fail(
            new DeliveryPending({
              deliveryId: DeliveryId.make("evt~ep"),
            })
          )
        ),
        ({ key }) => key
      )
    ).toStrictEqual(Option.some("deliveryPending"));
  });

  it("calls anything but the model's refusals unknown", () => {
    expect(webhookErrorOf(Exit.failCause(Cause.die("offline")))).toStrictEqual(
      Option.some({ key: "unknown" })
    );
  });
});

describe(webhookErrorOfRefusal, () => {
  it("explains what the routes answer by its tag and its fields", () => {
    expect(
      webhookErrorOfRefusal({ allowed: 10, code: "TooManyEndpoints" })
    ).toStrictEqual({
      allowed: 10,
      key: "tooMany",
    });
    expect(
      webhookErrorOfRefusal({ code: "InvalidUrl", problem: "notHttps" })
    ).toStrictEqual({
      key: "urlRefused",
      reason: "notHttps",
    });
    expect(
      webhookErrorOfRefusal({ code: "UrlNotDeliverable", reason: "notPublic" })
    ).toStrictEqual({
      key: "urlRefused",
      reason: "notPublic",
    });
    expect(
      webhookErrorOfRefusal({ code: "HeaderValuesRequired" })
    ).toStrictEqual({
      key: "headerValuesRequired",
    });
  });

  it("explains a refusal that carries nothing, and calls an unknown one unknown", () => {
    expect(webhookErrorOfRefusal({ code: "NotConfigured" })).toStrictEqual({
      key: "notConfigured",
    });
    expect(webhookErrorOfRefusal({ code: "InvalidRequest" })).toStrictEqual({
      key: "unknown",
    });
  });

  it("explains the API's own refusal of a permission, as the routes word it", () => {
    expect(webhookErrorOfRefusal({ code: "Forbidden" })).toStrictEqual({
      key: "forbidden",
    });
  });

  it("falls back to the limit and a generic reason when a field is missing", () => {
    expect(webhookErrorOfRefusal({ code: "TooManyEndpoints" })).toStrictEqual({
      allowed: 10,
      key: "tooMany",
    });
    expect(webhookErrorOfRefusal({ code: "InvalidUrl" })).toStrictEqual({
      key: "urlRefused",
      reason: "other",
    });
  });
});

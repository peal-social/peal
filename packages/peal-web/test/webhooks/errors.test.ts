import { describe, expect, it } from "@effect/vitest";
import { Cause, Exit, Option } from "effect";
import { TooManyEndpoints } from "peal-domain-webhooks/Endpoint/CreateEndpoint.command";
import { InvalidUrl } from "peal-domain-webhooks/Endpoint/InvalidUrl.rejection";
import { UrlNotDeliverable } from "peal-domain-webhooks/Reachable.middleware";
import { webhookErrorOf, webhookErrorOfRefusal } from "#webhooks/errors.ts";

describe(webhookErrorOf, () => {
  it("keeps how many endpoints a workspace may have", () => {
    expect(webhookErrorOf(Exit.fail(TooManyEndpoints.make({ allowed: 10 })))).toStrictEqual(
      Option.some({ allowed: 10, key: "tooMany" }),
    );
  });

  it("keeps why an address is refused, by the model's rules or the network's", () => {
    expect(webhookErrorOf(Exit.fail(InvalidUrl.make({ problem: "notHttps" })))).toStrictEqual(
      Option.some({ key: "urlRefused", reason: "notHttps" }),
    );
    expect(
      webhookErrorOf(Exit.fail(UrlNotDeliverable.make({ reason: "notPublic" }))),
    ).toStrictEqual(Option.some({ key: "urlRefused", reason: "notPublic" }));
  });

  it("calls anything but the model's refusals unknown", () => {
    expect(webhookErrorOf(Exit.failCause(Cause.die("offline")))).toStrictEqual(
      Option.some({ key: "unknown" }),
    );
  });
});

describe(webhookErrorOfRefusal, () => {
  it("explains what the routes answer by its tag and its fields", () => {
    expect(webhookErrorOfRefusal({ allowed: 10, code: "TooManyEndpoints" })).toStrictEqual({
      allowed: 10,
      key: "tooMany",
    });
    expect(webhookErrorOfRefusal({ code: "InvalidUrl", problem: "notHttps" })).toStrictEqual({
      key: "urlRefused",
      reason: "notHttps",
    });
    expect(webhookErrorOfRefusal({ code: "UrlNotDeliverable", reason: "notPublic" })).toStrictEqual(
      {
        key: "urlRefused",
        reason: "notPublic",
      },
    );
    expect(webhookErrorOfRefusal({ code: "HeaderValuesRequired" })).toStrictEqual({
      key: "headerValuesRequired",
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

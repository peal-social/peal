import { createHmac, randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { JsonValue, WebhookEvent } from "../src/index.ts";
import { verifyWebhook, WebhookVerificationError } from "../src/index.ts";

// Deliveries signed here with node:crypto, as Standard Webhooks specifies
// and as Peal's server signs: HMAC-SHA256, keyed with the bytes after
// `whsec_`, over `<id>.<timestamp>.<body>`, written `v1,<base64>`.
// Secrets are drawn for the run; ids and payloads are synthetic.

const secretOf = () => `whsec_${randomBytes(32).toString("base64")}`;

const macOf = (secret: string, content: Buffer) =>
  createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64"))
    .update(content)
    .digest("base64");

const now = new Date("2026-12-08T12:00:00Z");
const seconds = Math.floor(now.getTime() / 1000);
const id = "evt_synthetic_1";

const event = {
  data: { postId: "post_synthetic", workspaceId: "ws_synthetic" },
  id,
  timestamp: "2026-12-08T11:59:58.000Z",
  type: "post.published",
  version: 1,
  workspaceExternalId: null,
};

interface Delivery {
  readonly body: Buffer;
  readonly headers: Record<string, string>;
}

const signed = (
  secrets: readonly string[],
  body: Buffer,
  timestamp = seconds
): Delivery => ({
  body,
  headers: {
    "webhook-id": id,
    "webhook-signature": secrets
      .map(
        (secret) =>
          `v1,${macOf(secret, Buffer.concat([Buffer.from(`${id}.${timestamp}.`), body]))}`
      )
      .join(" "),
    "webhook-timestamp": timestamp.toString(),
  },
});

const jsonBody = (value: Readonly<Record<string, JsonValue>> = event) =>
  Buffer.from(JSON.stringify(value));

const codeOf = async (attempt: Promise<WebhookEvent>): Promise<string> => {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      return error.code;
    }

    throw error;
  }

  return "accepted";
};

describe("verifyWebhook", () => {
  it("accepts a delivery signed with the secret and returns its event", async () => {
    const secret = secretOf();
    const { body, headers } = signed([secret], jsonBody());

    await expect(
      verifyWebhook({ body: body.toString("utf-8"), headers, now, secret })
    ).resolves.toStrictEqual(event);
  });

  it("verifies the body as the bytes received, byte for byte", async () => {
    const secret = secretOf();

    const body = jsonBody({
      ...event,
      data: { caption: "Café, 東京 et 🚀", workspaceId: "ws_synthetic" },
    });

    const { headers } = signed([secret], body);

    const verified = await verifyWebhook({
      body: new Uint8Array(body),
      headers,
      now,
      secret,
    });

    expect(verified.data.caption).toBe("Café, 東京 et 🚀");

    const tampered = new Uint8Array(body);
    tampered[tampered.length - 3] = (tampered.at(-3) ?? 0) + 1;
    expect(
      await codeOf(verifyWebhook({ body: tampered, headers, now, secret }))
    ).toBe("invalid_signature");
  });

  it("accepts a delivery after a rotation under either secret, ignoring other versions", async () => {
    const retiring = secretOf();
    const current = secretOf();
    const { body, headers } = signed([retiring, current], jsonBody());

    const withOtherVersion = {
      ...headers,
      "webhook-signature": `v1a,${macOf(current, body)} ${headers["webhook-signature"]}`,
    };

    const codes = await Promise.all(
      [retiring, current].map(
        async (secret) =>
          await codeOf(
            verifyWebhook({ body, headers: withOtherVersion, now, secret })
          )
      )
    );

    expect(codes).toStrictEqual(["accepted", "accepted"]);

    expect(
      await codeOf(verifyWebhook({ body, headers, now, secret: secretOf() }))
    ).toBe("invalid_signature");
  });

  it("takes the secret with or without its whsec_ prefix", async () => {
    const secret = secretOf();
    const { body, headers } = signed([secret], jsonBody());

    expect(
      await codeOf(
        verifyWebhook({
          body,
          headers,
          now,
          secret: secret.slice("whsec_".length),
        })
      )
    ).toBe("accepted");
    expect(
      await codeOf(
        verifyWebhook({ body, headers, now, secret: "whsec_not base64!" })
      )
    ).toBe("invalid_secret");
  });

  it("refuses a timestamp more than the tolerance away, in either direction", async () => {
    const secret = secretOf();

    const codes = await Promise.all(
      [-301, 301, -299, 299].map(async (offset) => {
        const { body, headers } = signed(
          [secret],
          jsonBody(),
          seconds + offset
        );

        return await codeOf(verifyWebhook({ body, headers, now, secret }));
      })
    );

    expect(codes).toStrictEqual([
      "timestamp_out_of_range",
      "timestamp_out_of_range",
      "accepted",
      "accepted",
    ]);

    const { body, headers } = signed([secret], jsonBody(), seconds - 301);
    expect(
      await codeOf(
        verifyWebhook({ body, headers, now, secret, toleranceSeconds: 600 })
      )
    ).toBe("accepted");
  });

  it("refuses a tolerance or a time it cannot compare, instead of accepting any timestamp", async () => {
    const secret = secretOf();

    const { body, headers } = signed(
      [secret],
      jsonBody(),
      seconds - 31_536_000
    );

    const refusal = async (options: {
      readonly toleranceSeconds?: number;
      readonly now?: Date;
    }) => {
      try {
        await verifyWebhook({ body, headers, now, secret, ...options });
      } catch (error) {
        return error instanceof RangeError ? "range_error" : String(error);
      }

      return "accepted";
    };

    expect(await refusal({ toleranceSeconds: Number.NaN })).toBe("range_error");
    expect(await refusal({ toleranceSeconds: -1 })).toBe("range_error");
    expect(await refusal({ toleranceSeconds: Number.POSITIVE_INFINITY })).toBe(
      "range_error"
    );
    expect(await refusal({ now: new Date("not a date") })).toBe("range_error");
  });

  it("names what is wrong with a malformed delivery", async () => {
    const secret = secretOf();
    const { body, headers } = signed([secret], jsonBody());

    const check = async (changed: Record<string, string>, raw = body) =>
      await codeOf(verifyWebhook({ body: raw, headers: changed, now, secret }));

    const withoutId = Object.fromEntries(
      Object.entries(headers).filter(([name]) => name !== "webhook-id")
    );

    expect(await check(withoutId)).toBe("missing_header");
    expect(await check({ ...headers, "webhook-signature": "" })).toBe(
      "missing_header"
    );
    expect(
      await check({ ...headers, "webhook-timestamp": "1765195200.5" })
    ).toBe("invalid_timestamp");
    expect(await check({ ...headers, "webhook-timestamp": "soon" })).toBe(
      "invalid_timestamp"
    );
    expect(await check({ ...headers, "webhook-signature": "v1,%%%" })).toBe(
      "invalid_signature"
    );
    expect(await check({ ...headers, "webhook-signature": "garbage" })).toBe(
      "invalid_signature"
    );

    const notJson = signed([secret], Buffer.from("not json"));
    expect(await check(notJson.headers, notJson.body)).toBe("invalid_payload");

    const notEvent = signed([secret], jsonBody({ hello: "world" }));
    expect(await check(notEvent.headers, notEvent.body)).toBe(
      "invalid_payload"
    );
  });

  it("reads the headers from a Headers, a mixed-case record or a record of arrays", async () => {
    const secret = secretOf();
    const { body, headers } = signed([secret], jsonBody());

    const mixed = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [
        name.toUpperCase(),
        value,
      ])
    );

    const arrays = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name, [value]])
    );

    const codes = await Promise.all(
      [new Headers(headers), mixed, arrays].map(
        async (given) =>
          await codeOf(verifyWebhook({ body, headers: given, now, secret }))
      )
    );

    expect(codes).toStrictEqual(["accepted", "accepted", "accepted"]);
  });

  it("reads the headers from a Headers of another implementation, as a fetch polyfill gives", async () => {
    const secret = secretOf();
    const { body, headers } = signed([secret], jsonBody());

    // Not the global class: what a polyfill or another realm hands over.
    class OtherHeaders {
      readonly #values: ReadonlyMap<string, string>;

      constructor(values: Readonly<Record<string, string>>) {
        this.#values = new Map(
          Object.entries(values).map(([name, value]) => [
            name.toLowerCase(),
            value,
          ])
        );
      }

      get(name: string): string | null {
        return this.#values.get(name.toLowerCase()) ?? null;
      }
    }

    expect(
      await codeOf(
        verifyWebhook({ body, headers: new OtherHeaders(headers), now, secret })
      )
    ).toBe("accepted");
  });
});

import { describe, expect, it } from "@effect/vitest";
import {
  defaultPostHogHost,
  handleSitePulse,
  isIpAddress,
  maxSiteBodyBytes,
} from "../src/SitePulseWorker.ts";

const postRequest = (url: string, init: RequestInit = {}) =>
  new Request(url, {
    ...init,
    method: init.method ?? "POST",
  });

describe("SitePulse edge Worker", () => {
  it("returns 404 when PEAL_POSTHOG_SITE is off or unset", async () => {
    const req = postRequest("https://peal.social/pulse/site/e/", { body: "{}" });
    expect((await handleSitePulse(req, {})).status).toBe(404);
    expect((await handleSitePulse(req, { PEAL_POSTHOG_SITE: "off" })).status).toBe(404);
  });

  it("only relays /pulse/site/e/ via POST", async () => {
    const env = { PEAL_POSTHOG_SITE: "on" };
    expect(
      (await handleSitePulse(postRequest("https://peal.social/pulse/site/s/"), env)).status,
    ).toBe(404);
    expect(
      (
        await handleSitePulse(
          postRequest("https://peal.social/pulse/site/e/", { method: "GET" }),
          env,
        )
      ).status,
    ).toBe(405);
  });

  it("forwards accept, content-type, user-agent, and validated cf-connecting-ip while stripping cookies", async () => {
    let seenUrl = "";
    let seenHeaders: Headers | undefined;
    const reply = await handleSitePulse(
      postRequest("https://peal.social/pulse/site/e/?ip=0&ver=1.2.3", {
        body: '{"event":"$pageview"}',
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "user-agent": "SyntheticBrowser/1.0",
          cookie: "session=secret-cookie",
          authorization: "Bearer secret",
          "cf-connecting-ip": "203.0.113.42",
        },
      }),
      { PEAL_POSTHOG_SITE: "on" },
      async (url, init) => {
        seenUrl = url;
        seenHeaders = new Headers(init.headers);
        return new Response('{"status":1}', {
          status: 200,
          headers: {
            "content-type": "application/json",
            "set-cookie": "ph_tracking=must-be-stripped",
          },
        });
      },
    );

    expect(reply.status).toBe(200);
    expect(await reply.text()).toBe('{"status":1}');
    expect(reply.headers.get("content-type")).toBe("application/json");
    expect(reply.headers.get("set-cookie")).toBeNull();
    expect(seenUrl).toBe(`${defaultPostHogHost}/e/?ip=0&ver=1.2.3`);
    expect(seenHeaders?.get("content-type")).toBe("application/json");
    expect(seenHeaders?.get("user-agent")).toBe("SyntheticBrowser/1.0");
    expect(seenHeaders?.get("x-forwarded-for")).toBe("203.0.113.42");
    expect(seenHeaders?.get("cookie")).toBeNull();
    expect(seenHeaders?.get("authorization")).toBeNull();
  });

  it("rejects declared and streamed payloads exceeding 256 KiB with 413", async () => {
    const env = { PEAL_POSTHOG_SITE: "on" };
    const declaredTooBig = postRequest("https://peal.social/pulse/site/e/", {
      body: "{}",
      headers: { "content-length": String(maxSiteBodyBytes + 1) },
    });
    expect((await handleSitePulse(declaredTooBig, env)).status).toBe(413);

    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(maxSiteBodyBytes + 10));
        controller.close();
      },
    });
    const streamedTooBig = postRequest("https://peal.social/pulse/site/e/", {
      body: oversizedStream,
    });
    expect((await handleSitePulse(streamedTooBig, env)).status).toBe(413);
  });

  it("returns 502 on upstream network error and 504 on timeout", async () => {
    const env = { PEAL_POSTHOG_SITE: "on" };
    const req = postRequest("https://peal.social/pulse/site/e/", { body: "{}" });
    const failed = await handleSitePulse(req, env, async () => {
      throw new Error("network down");
    });
    expect(failed.status).toBe(502);

    const req2 = postRequest("https://peal.social/pulse/site/e/", { body: "{}" });
    const timedOut = await handleSitePulse(
      req2,
      env,
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      20,
    );
    expect(timedOut.status).toBe(504);
  });

  it("validates IPv4 and IPv6 addresses", () => {
    expect(isIpAddress("203.0.113.7")).toBe(true);
    expect(isIpAddress("2001:db8::1")).toBe(true);
    expect(isIpAddress("999.0.0.1")).toBe(false);
    expect(isIpAddress("not-an-ip")).toBe(false);
  });
});

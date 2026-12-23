import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PealClient, PealEnvironment, PealWebhookVerificationError } from "../../src/index";

const secret = `whsec_${btoa("peal_sdk_test_secret")}`;

const signedRequest = async (body: string) => {
  const id = "evt_1";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode("peal_sdk_test_secret"),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${id}.${timestamp}.${body}`));

  return new Headers({
    "webhook-id": id,
    "webhook-signature": `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`,
    "webhook-timestamp": timestamp,
  });
};

const requestedUrl = async (options?: PealClient.Options): Promise<{ auth: string | null; url: string }> => {
  let seen = { auth: null as string | null, url: "" };
  const client = new PealClient({
    ...options,
    fetch: async (url, init) => {
      seen = { auth: new Headers(init?.headers).get("authorization"), url: String(url) };

      return new Response(JSON.stringify({ posts: {} }), {
        headers: { "content-type": "application/json" },
      });
    },
  });

  await client.posts.get("ws_northstar");

  return seen;
};

describe("PealClient", () => {
  beforeEach(() => {
    vi.stubEnv("PEAL_API_KEY", "peal_sk_env");
    vi.stubEnv("PEAL_BASE_URL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("needs no options and defaults to the Peal API", async () => {
    expect(await requestedUrl()).toEqual({
      auth: "Bearer peal_sk_env",
      url: "https://api.peal.social/v1/WorkspacePosts/ws_northstar",
    });
    expect(new PealClient()).toBeInstanceOf(PealClient);
  });

  it("sends requests to PEAL_BASE_URL unless the caller chooses a server", async () => {
    vi.stubEnv("PEAL_BASE_URL", "https://peal.example.com");

    expect((await requestedUrl()).url).toContain("https://peal.example.com/v1/");
    expect((await requestedUrl({ baseUrl: "https://other.example.com" })).url).toContain("https://other.example.com/v1/");
    expect((await requestedUrl({ environment: PealEnvironment.Local })).url).toContain("http://127.0.0.1:4000/v1/");
  });

  it("rejects an empty base URL, and a base URL with an environment", () => {
    expect(() => new PealClient({ baseUrl: " " })).toThrow("must not be empty");
    expect(() => new PealClient({ baseUrl: "https://a.example.com", environment: PealEnvironment.Local })).toThrow("not both");
  });
});

describe("webhooks", () => {
  const body = JSON.stringify({ data: { postId: "post_1" }, event_id: "evt_1", timestamp: 1, type: "post.published" });

  it("returns a signed event", async () => {
    const { webhooks } = new PealClient({ token: "test" });
    const headers = await signedRequest(body);

    expect((await webhooks.constructEvent(body, headers, secret)).type).toBe("post.published");
    expect(await webhooks.verifySignature(body, headers, secret)).toBe(true);
  });

  it("rejects a changed body", async () => {
    const { webhooks } = new PealClient({ token: "test" });

    await expect(webhooks.constructEvent(`${body} `, await signedRequest(body), secret)).rejects.toBeInstanceOf(
      PealWebhookVerificationError
    );
  });

  it("keeps the generated endpoints", () => {
    expect(new PealClient({ token: "test" }).webhooks.register).toBeTypeOf("function");
  });
});

describe("streams", () => {
  it("yield the new state", async () => {
    const client = new PealClient({
      token: "test",
      fetch: async () =>
        new Response('event: message\ndata: {"state":{"posts":{}},"cursor":1,"position":null}\n\n', {
          headers: { "content-type": "text/event-stream" },
        }),
    });
    const states = [];

    for await (const event of await client.posts.watch("ws_northstar")) {
      states.push(event.state);
    }

    expect(states).toEqual([{ posts: {} }]);
  });
});

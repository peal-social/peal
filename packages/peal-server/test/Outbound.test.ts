import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { assert, describe, it } from "@effect/vitest";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Dns from "effect/net/Dns";
import * as NetAddress from "effect/net/NetAddress";
import * as Stream from "effect/Stream";
import { OutboundGuard, outboundGuard } from "../src/Outbound/OutboundGuard.ts";
import { isPublicAddress } from "../src/Outbound/PublicAddress.ts";
import { PublicHttp, PublicHttpOver } from "../src/Outbound/PublicHttp.ts";
import { nodeTransport, Transport } from "../src/Outbound/Transport.ts";
import { PlatformHttp, PlatformHttpLive } from "../src/Platforms/PlatformHttp.ts";

// The guarded client that webhooks' receivers and feeds' reads share,
// against a static resolver and a local HTTP server: nothing leaves the
// machine. Synthetic names and addresses only.

const zone = {
  "receiver.example": ["34.120.0.10", "2600:1900::10"],
  "mixed.example": ["34.120.0.10", "10.0.0.5"],
  "inside.example": ["192.168.1.20"],
  "mapped.example": ["::ffff:127.0.0.1"],
  "nas.home.example": ["127.0.0.1"],
};

const dns = Layer.succeed(
  Dns.Dns,
  Dns.make({
    lookup: (host) => {
      const name = String(host);
      if (name === "broken.example")
        return Effect.fail(
          new Dns.DnsError({ reason: "Timeout", method: "lookup", hostname: name }),
        );
      const addresses = zone[name as keyof typeof zone];
      return addresses === undefined
        ? Effect.fail(new Dns.DnsError({ reason: "NotFound", method: "lookup", hostname: name }))
        : Effect.succeed(addresses.map((address) => NetAddress.ipFromStringUnsafe(address)));
    },
  }),
);

const guard = outboundGuard({
  allowedHosts: new Set(["nas.home.example"]),
  ownOrigin: new URL("https://app.peal.test"),
}).pipe(Layer.provide(dns));

const check = (url: string) =>
  Effect.flatMap(OutboundGuard, (g) => g.check(new URL(url))).pipe(Effect.provide(guard));
const reasonOf = (url: string) =>
  check(url).pipe(
    Effect.match({ onSuccess: () => "sent", onFailure: (refused) => refused.reason }),
  );

describe("public addresses", () => {
  it("are told from every reserved range, an IPv4 address inside IPv6 judged as IPv4", () => {
    const publicOnes = ["34.120.0.10", "8.8.4.4", "2600:1900::10", "::ffff:34.120.0.10"];
    const reserved = [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "192.0.2.1",
      "198.18.0.1",
      "203.0.113.5",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "64:ff9b::a00:1",
      "2001:db8::1",
      "2002::1",
      "2001::1",
      "fec0::1",
      "ff02::1",
    ];
    for (const address of publicOnes)
      assert.isTrue(isPublicAddress(NetAddress.ipFromStringUnsafe(address)), address);
    for (const address of reserved)
      assert.isFalse(isPublicAddress(NetAddress.ipFromStringUnsafe(address)), address);
  });
});

describe("the outbound guard", () => {
  it.effect("sends to a public host, pinned to the first address it checked", () =>
    Effect.gen(function* () {
      const destination = yield* check("https://receiver.example/hooks?token=synthetic");
      assert.strictEqual(destination.address, "34.120.0.10");
      assert.strictEqual(destination.family, 4);
      assert.strictEqual(destination.url.hostname, "receiver.example");
    }),
  );

  it.effect("refuses what is not HTTPS on the default port", () =>
    Effect.gen(function* () {
      const plainHttp = yield* reasonOf("http://receiver.example/");
      assert.strictEqual(plainHttp, "notHttps");
      const customPort = yield* reasonOf("https://receiver.example:8443/");
      assert.strictEqual(customPort, "notHttps");
    }),
  );

  it.effect(
    "refuses a host with any address that is not public, and literals inside the network",
    () =>
      Effect.gen(function* () {
        const privateHost = yield* reasonOf("https://inside.example/");
        assert.strictEqual(privateHost, "notPublic");
        const mixedHost = yield* reasonOf("https://mixed.example/");
        assert.strictEqual(mixedHost, "notPublic");
        const mappedHost = yield* reasonOf("https://mapped.example/");
        assert.strictEqual(mappedHost, "notPublic");
        const loopbackV4 = yield* reasonOf("https://127.0.0.1/");
        assert.strictEqual(loopbackV4, "notPublic");
        const mappedLoopback = yield* reasonOf("https://[::ffff:7f00:1]/");
        assert.strictEqual(mappedLoopback, "notPublic");
        const loopbackV6 = yield* reasonOf("https://[::1]/");
        assert.strictEqual(loopbackV6, "notPublic");
        const linkLocal = yield* reasonOf("https://169.254.169.254/latest");
        assert.strictEqual(linkLocal, "notPublic");
      }),
  );

  it.effect("refuses Peal's own origin, with or without a trailing dot", () =>
    Effect.gen(function* () {
      const exactOrigin = yield* reasonOf("https://app.peal.test/api/webhooks");
      assert.strictEqual(exactOrigin, "ownServer");
      const trailingDot = yield* reasonOf("https://APP.peal.test./api");
      assert.strictEqual(trailingDot, "ownServer");
    }),
  );

  it.effect("tells a name that does not exist from a lookup failing for now", () =>
    Effect.gen(function* () {
      const unknownHost = yield* reasonOf("https://nowhere.example/");
      assert.strictEqual(unknownHost, "unknownHost");
      const brokenHost = yield* reasonOf("https://broken.example/");
      assert.strictEqual(brokenHost, "lookupFailed");
    }),
  );

  it.effect("lets the operator's allowed hosts through, still over HTTPS", () =>
    Effect.gen(function* () {
      const destination = yield* check("https://nas.home.example/feed.xml");
      assert.strictEqual(destination.address, "127.0.0.1");
      const insecureAllowed = yield* reasonOf("http://nas.home.example/feed.xml");
      assert.strictEqual(insecureAllowed, "notHttps");
    }),
  );
});

interface Seen {
  readonly host: string;
  readonly method: string;
  readonly path: string;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
}

/** A local server that answers as `answer` says, and records what it was sent; closed with the scope. */
const localServer = (
  answer: (request: http.IncomingMessage, response: http.ServerResponse) => void,
) =>
  Effect.acquireRelease(
    Effect.callback<{
      readonly server: http.Server;
      readonly port: number;
      readonly seen: Array<Seen>;
    }>((resume) => {
      const seen: Array<Seen> = [];
      const server = http.createServer((request, response) => {
        const chunks: Array<Buffer> = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
          seen.push({
            host: request.headers.host ?? "",
            method: request.method ?? "",
            path: request.url ?? "",
            headers: request.headers,
            body: Buffer.concat(chunks).toString(),
          });
          answer(request, response);
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo;
        resume(Effect.succeed({ server, port, seen }));
      });
    }),
    ({ server }) =>
      Effect.callback<void>((resume) => {
        server.closeAllConnections();
        server.close(() => resume(Effect.void));
      }),
  );

/** The transport, in plain HTTP to a local port, for these tests only. */
const transportOn = (port: number) =>
  Transport.pipe(Effect.provide(nodeTransport({ secure: false, port })));

describe("the transport", () => {
  it.effect("fails a header it cannot send as TransportFailed, sending nothing", () =>
    Effect.gen(function* () {
      const local = yield* localServer((_, response) => {
        response.writeHead(204);
        response.end();
      });
      const transport = yield* transportOn(local.port);
      const failed = yield* transport
        .exchange({
          destination: {
            url: new URL("https://receiver.example/hooks"),
            address: "127.0.0.1",
            family: 4,
          },
          method: "POST",
          headers: { "x-synthetic": "line\r\nInjected: yes" },
          body: null,
          maxBytes: 1024,
        })
        .pipe(Effect.flip);
      assert.strictEqual(failed._tag, "TransportFailed");
      assert.strictEqual(local.seen.length, 0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "connects to the address checked, with the name as the Host, and follows no redirect",
    () =>
      Effect.gen(function* () {
        const local = yield* localServer((_, response) => {
          response.writeHead(302, { location: "https://elsewhere.example/" });
          response.end();
        });
        const transport = yield* transportOn(local.port);
        const answer = yield* transport.exchange({
          destination: {
            url: new URL("https://receiver.example/hooks?token=synthetic"),
            address: "127.0.0.1",
            family: 4,
          },
          method: "POST",
          headers: { "content-type": "application/json" },
          body: new TextEncoder().encode('{"synthetic":true}'),
          maxBytes: 1024,
        });
        assert.strictEqual(answer.status, 302);
        assert.strictEqual(local.seen.length, 1);
        assert.strictEqual(local.seen[0]?.host, "receiver.example");
        assert.strictEqual(local.seen[0]?.path, "/hooks?token=synthetic");
        assert.strictEqual(local.seen[0]?.body, '{"synthetic":true}');
        assert.isUndefined(local.seen[0]?.headers["traceparent"]);
      }).pipe(Effect.scoped),
  );

  it.effect("reads an answer up to the limit, and says it overflowed", () =>
    Effect.gen(function* () {
      const local = yield* localServer((_, response) => {
        response.writeHead(500);
        response.end("x".repeat(5000));
      });
      const transport = yield* transportOn(local.port);
      const destination = {
        url: new URL("https://receiver.example/"),
        address: "127.0.0.1",
        family: 4 as const,
      };
      const cut = yield* transport.exchange({
        destination,
        method: "GET",
        headers: {},
        body: null,
        maxBytes: 100,
      });
      assert.strictEqual(cut.status, 500);
      assert.strictEqual(cut.body.byteLength, 100);
      assert.isTrue(cut.overflowed);
      const whole = yield* transport.exchange({
        destination,
        method: "GET",
        headers: {},
        body: null,
        maxBytes: 5000,
      });
      assert.strictEqual(whole.body.byteLength, 5000);
      assert.isFalse(whole.overflowed);
    }).pipe(Effect.scoped),
  );

  it.effect("fails when nothing listens", () =>
    Effect.gen(function* () {
      const transport = yield* transportOn(9);
      const exit = yield* transport
        .exchange({
          destination: {
            url: new URL("https://receiver.example/"),
            address: "127.0.0.1",
            family: 4,
          },
          method: "GET",
          headers: {},
          body: null,
          maxBytes: 10,
        })
        .pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(exit));
    }),
  );
});

describe("the public HTTP client", () => {
  it.live("checks before it sends, and gives up after its time, dropping the connection", () =>
    Effect.gen(function* () {
      let opened = 0;
      const local = yield* localServer(() => {
        // Never answers.
        opened += 1;
      });
      const client = PublicHttpOver.pipe(
        Layer.provide(guard),
        Layer.provide(nodeTransport({ secure: false, port: local.port })),
      );
      const send = (url: string, timeout: Duration.Input = "200 millis") =>
        Effect.flatMap(PublicHttp, (h) =>
          h.send({
            url: new URL(url),
            method: "GET",
            headers: {},
            body: null,
            maxBytes: 10,
            timeout,
          }),
        ).pipe(
          Effect.provide(client),
          Effect.match({ onSuccess: () => "answered", onFailure: (failure) => failure._tag }),
        );
      // The allowed host resolves inside the network: it is the one the local server stands for.
      const slowOutcome = yield* send("https://nas.home.example/slow");
      assert.strictEqual(slowOutcome, "OutboundTimedOut");
      assert.strictEqual(opened, 1);
      const insideOutcome = yield* send("https://inside.example/");
      assert.strictEqual(insideOutcome, "OutboundRefused");
      assert.strictEqual(opened, 1);
    }).pipe(Effect.scoped),
  );
});

describe("the platforms' HTTP client", () => {
  it.live(
    "sends every method a platform's API takes, Mastodon's edit (PUT) and delete (DELETE) included",
    () =>
      Effect.gen(function* () {
        const local = yield* localServer((_, response) => {
          response.writeHead(200, { "content-type": "application/json" });
          response.end("{}");
        });
        const client = PlatformHttpLive.pipe(
          Layer.provide(PublicHttpOver),
          Layer.provide(guard),
          Layer.provide(nodeTransport({ secure: false, port: local.port })),
        );
        const statuses = yield* Effect.gen(function* () {
          const platform = yield* PlatformHttp;
          const body = new TextEncoder().encode('{"status":"synthetic"}');
          return yield* Effect.forEach(
            ["GET", "POST", "PUT", "PATCH", "DELETE"] as const,
            (method) =>
              platform
                .send({
                  url: new URL("https://nas.home.example/api/v1/statuses/1"),
                  method,
                  headers: {},
                  body: method === "GET" ? null : body,
                })
                .pipe(Effect.map((answer) => answer.status)),
            { concurrency: 1 },
          );
        }).pipe(Effect.provide(client));
        assert.deepStrictEqual(statuses, [200, 200, 200, 200, 200]);
        assert.deepStrictEqual(
          local.seen.map((seen) => seen.method),
          ["GET", "POST", "PUT", "PATCH", "DELETE"],
        );
        assert.strictEqual(local.seen[2]?.body, '{"status":"synthetic"}');
      }).pipe(Effect.scoped),
  );

  it.live(
    "streams a large body a chunk at a time with its length, and a chunk that fails cuts the request, its error kept",
    () =>
      Effect.gen(function* () {
        const local = yield* localServer((_, response) => {
          response.writeHead(204);
          response.end();
        });
        const client = PlatformHttpLive.pipe(
          Layer.provide(PublicHttpOver),
          Layer.provide(guard),
          Layer.provide(nodeTransport({ secure: false, port: local.port })),
        );
        const chunk = (fill: string) => new TextEncoder().encode(fill.repeat(64 * 1024));
        let pulled = 0;
        const chunks = Stream.fromIterable(["a", "b", "c"]).pipe(
          Stream.map((fill) => {
            pulled += 1;
            return chunk(fill);
          }),
        );
        const url = new URL("https://nas.home.example/upload");
        const [answer, cut] = yield* Effect.gen(function* () {
          const platform = yield* PlatformHttp;
          const answered = yield* platform.send({
            url,
            method: "PUT",
            headers: {},
            body: null,
            stream: { length: 3 * 64 * 1024, chunks },
          });
          const failing = Stream.concat(
            Stream.make(chunk("d")),
            Stream.fail("synthetic store down" as const),
          );
          const failed = yield* platform
            .send({
              url,
              method: "PUT",
              headers: {},
              body: null,
              stream: { length: 2 * 64 * 1024, chunks: failing },
            })
            .pipe(Effect.flip);

          return [answered, failed] as const;
        }).pipe(Effect.provide(client));
        assert.strictEqual(answer.status, 204);
        assert.strictEqual(pulled, 3);
        assert.strictEqual(local.seen.length, 1);
        assert.strictEqual(local.seen[0]?.headers["content-length"], String(3 * 64 * 1024));
        assert.strictEqual(
          local.seen[0]?.body,
          "a".repeat(64 * 1024) + "b".repeat(64 * 1024) + "c".repeat(64 * 1024),
        );
        // The stream's own failure, not a lost answer; the host never saw a whole request.
        assert.strictEqual(cut, "synthetic store down");
        assert.strictEqual(local.seen.length, 1);
      }).pipe(Effect.scoped),
  );
});

import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Dns from "effect/net/Dns";
import * as Predicate from "effect/Predicate";
import * as TestClock from "effect/testing/TestClock";
import { FeedId } from "peal-domain-publishing/Feeds/Feed.id";
import type { Answer as ReadAnswer } from "peal-domain-publishing/Feeds/Reader.external";
import { Reader } from "peal-domain-publishing/Feeds/Reader.external";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { outboundGuard } from "../../src/Outbound/OutboundGuard.ts";
import { PublicHttpOver } from "../../src/Outbound/PublicHttp.ts";
import {
  type Answer,
  type Exchange,
  Transport,
  TransportFailed,
} from "../../src/Outbound/Transport.ts";
import { FeedReaderLive } from "../../src/Publishing/Feeds/FeedReaderLive.ts";
import { maxFeedBytes } from "../../src/Publishing/Feeds/Limits.ts";

// The feed reader over the real guard and client, with a static resolver
// and a fake transport that plays the hosts: what it sends, where it
// connects, what it reads, and every way it refuses. Synthetic hosts and
// addresses only: nothing leaves the process.

const zone = Dns.layerStatic({
  hosts: {
    "blog.example": ["93.184.215.14"],
    "mirror.example": ["93.184.215.15"],
    "inside.example": ["10.0.0.5"],
    "metadata.example": ["169.254.169.254"],
    "rebound.example": ["93.184.215.16", "127.0.0.1"],
    "mapped.example": ["::ffff:192.168.1.1"],
  },
}).pipe(Layer.orDie);

/** How the fake host answers a path: an answer, a broken connection, or never. */
type Route = Answer | "broken" | "never" | ((exchange: Exchange) => Answer);

const answer = (status: number, body = "", headers: Record<string, string> = {}): Answer => ({
  status,
  headers,
  body: new TextEncoder().encode(body),
  overflowed: false,
});
const serving = (body: string, headers: Record<string, string> = {}) => answer(200, body, headers);
const redirectingTo = (location: string) => answer(302, "", { location });

/** A reader over hosts that answer as `routes` says (by host and path), and the exchanges it sent. */
const readerOver = (routes: Record<string, Route>) => {
  const sent: Array<Exchange> = [];
  const transport = Layer.succeed(
    Transport,
    Transport.of({
      exchange: (exchange) => {
        sent.push(exchange);
        const route =
          routes[`${exchange.destination.url.host}${exchange.destination.url.pathname}`];
        if (route === undefined) return Effect.succeed(answer(404));
        if (route === "broken") return Effect.fail(new TransportFailed());
        if (route === "never") return Effect.never;
        const given = Predicate.isFunction(route) ? route(exchange) : route;
        // As the real transport: at most `maxBytes` read, and whether more came.
        return Effect.succeed({
          ...given,
          body: given.body.subarray(0, exchange.maxBytes),
          overflowed: given.body.byteLength > exchange.maxBytes,
        });
      },
    }),
  );
  const layer = FeedReaderLive.pipe(
    Layer.provide(PublicHttpOver),
    Layer.provide(
      outboundGuard({ allowedHosts: new Set(), ownOrigin: new URL("https://peal.test") }),
    ),
    Layer.provide(Layer.mergeAll(zone, transport)),
  );
  return { layer, sent };
};

const reading = (address: string, validators: { etag?: string; lastModified?: string } = {}) =>
  Reader.use((reader) =>
    reader.read({
      feedId: FeedId.make("feed-1"),
      workspaceId: WorkspaceId.make("ws-1"),
      address,
      etag: validators.etag ?? null,
      lastModified: validators.lastModified ?? null,
    }),
  ).pipe(Effect.provide(RuntimeContext.phantom));

const failureOf = (answered: ReadAnswer) =>
  answered._tag === "Failed" ? answered.failure : answered._tag;

const rssOf = (items: ReadonlyArray<{ guid: string; title: string }>) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Synthetic</title>${items
    .map(({ guid, title }) => `<item><guid>${guid}</guid><title>${title}</title></item>`)
    .join("")}</channel></rss>`;
const oneItem = rssOf([{ guid: "synthetic-1", title: "One" }]);

// A feed of exactly `size` bytes, a comment making up the length.
const padded = (size: number) => {
  const start = `<?xml version="1.0"?><rss version="2.0"><channel><title>Big</title>`;
  const end = "</channel></rss>";
  return `${start}<!--${"x".repeat(size - start.length - end.length - 7)}-->${end}`;
};

describe("reading a feed", () => {
  it.effect("reads it as a feed reader, at the address checked, and keeps its validators", () => {
    const host = readerOver({
      "blog.example/feed": serving(oneItem, {
        "content-type": "text/html",
        etag: '"v1"',
        "last-modified": "Mon, 15 Jun 2026 07:00:00 GMT",
      }),
    });
    return Effect.gen(function* () {
      const read = yield* reading("https://blog.example/feed");
      assert.strictEqual(read._tag, "Read");
      if (read._tag === "Read") {
        assert.strictEqual(read.title, "Synthetic");
        assert.lengthOf(read.items, 1);
        assert.match(read.items[0]?.digest ?? "", /^[0-9a-f]{64}$/u);
        assert.strictEqual(read.items[0]?.title, "One");
        assert.strictEqual(read.etag, '"v1"');
        assert.strictEqual(read.lastModified, "Mon, 15 Jun 2026 07:00:00 GMT");
      }
      const [request] = host.sent;
      assert.strictEqual(request?.destination.address, "93.184.215.14");
      assert.strictEqual(request?.method, "GET");
      assert.include(request?.headers["accept"] ?? "", "application/rss+xml");
      assert.match(request?.headers["user-agent"] ?? "", /^Peal feed reader/u);
      assert.isUndefined(request?.headers["cookie"]);
      assert.isUndefined(request?.headers["authorization"]);
      assert.isUndefined(request?.headers["traceparent"]);
      assert.strictEqual(request?.maxBytes, maxFeedBytes + 1);
    }).pipe(Effect.provide(host.layer));
  });

  it.effect("gives the same digest to the same item, read twice", () => {
    const host = readerOver({ "blog.example/feed": serving(oneItem) });
    return Effect.gen(function* () {
      const first = yield* reading("https://blog.example/feed");
      const second = yield* reading("https://blog.example/feed");
      assert.isTrue(
        first._tag === "Read" &&
          second._tag === "Read" &&
          first.items[0]?.digest === second.items[0]?.digest,
      );
    }).pipe(Effect.provide(host.layer));
  });

  it.effect("sends the last read's validators back, and takes a 304", () => {
    const host = readerOver({
      "blog.example/feed": (exchange) =>
        exchange.headers["if-none-match"] === '"v1"' ? answer(304) : serving(oneItem),
    });
    return Effect.gen(function* () {
      const read = yield* reading("https://blog.example/feed", {
        etag: '"v1"',
        lastModified: "Mon, 15 Jun 2026 07:00:00 GMT",
      });
      assert.strictEqual(read._tag, "NotModified");
      assert.strictEqual(
        host.sent[0]?.headers["if-modified-since"],
        "Mon, 15 Jun 2026 07:00:00 GMT",
      );
    }).pipe(Effect.provide(host.layer));
  });

  it.effect(
    "follows three redirects, each checked and sent where it was checked, and refuses a fourth",
    () => {
      const host = readerOver({
        "blog.example/feed": serving(oneItem),
        "blog.example/r1": redirectingTo("/r2"),
        "blog.example/r2": redirectingTo("https://mirror.example/r3"),
        "mirror.example/r3": redirectingTo("https://blog.example/feed"),
        "blog.example/r4": redirectingTo("/r1"),
      });
      return Effect.gen(function* () {
        assert.strictEqual((yield* reading("https://blog.example/r1"))._tag, "Read");
        assert.deepStrictEqual(
          host.sent.map(
            ({ destination }) =>
              `${destination.url.host}${destination.url.pathname}@${destination.address}`,
          ),
          [
            "blog.example/r1@93.184.215.14",
            "blog.example/r2@93.184.215.14",
            "mirror.example/r3@93.184.215.15",
            "blog.example/feed@93.184.215.14",
          ],
        );
        const fourth = yield* reading("https://blog.example/r4");
        assert.strictEqual(failureOf(fourth), "unreachable");
      }).pipe(Effect.provide(host.layer));
    },
  );

  it.effect(
    "refuses a redirect to a host inside, as the guard resolves it, without sending there",
    () => {
      const host = readerOver({
        "blog.example/cloud": redirectingTo("https://metadata.example/latest/meta-data"),
        "blog.example/inside": redirectingTo("https://inside.example/feed"),
        "blog.example/literal": redirectingTo("https://[::1]/feed"),
        "blog.example/mixed": redirectingTo("https://rebound.example/feed"),
        "blog.example/mapped": redirectingTo("https://mapped.example/feed"),
        "blog.example/plain": redirectingTo("http://blog.example/feed"),
        "blog.example/own": redirectingTo("https://peal.test/api/anything"),
      });
      return Effect.gen(function* () {
        for (const path of [
          "/inside",
          "/cloud",
          "/literal",
          "/mixed",
          "/mapped",
          "/plain",
          "/own",
        ]) {
          const read = yield* reading(`https://blog.example${path}`);
          assert.strictEqual(failureOf(read), "refused", path);
        }
        assert.isTrue(
          host.sent.every(({ destination }) => destination.url.host === "blog.example"),
        );
      }).pipe(Effect.provide(host.layer));
    },
  );

  it.effect(
    "refuses an address inside before sending anything, and cannot reach a name that does not resolve",
    () => {
      const host = readerOver({});
      return Effect.gen(function* () {
        const inside = yield* reading("https://inside.example/feed");
        assert.strictEqual(failureOf(inside), "refused");
        const privateIpv4 = yield* reading("https://10.1.2.3/feed");
        assert.strictEqual(failureOf(privateIpv4), "refused");
        const linkLocalIpv6 = yield* reading("https://[fe80::1]/feed");
        assert.strictEqual(failureOf(linkLocalIpv6), "refused");
        const customPort = yield* reading("https://blog.example:8443/feed");
        assert.strictEqual(failureOf(customPort), "refused");
        const malformed = yield* reading("not an address");
        assert.strictEqual(failureOf(malformed), "refused");
        const unresolved = yield* reading("https://nowhere.example/feed");
        assert.strictEqual(failureOf(unresolved), "unreachable");
        assert.lengthOf(host.sent, 0);
      }).pipe(Effect.provide(host.layer));
    },
  );

  it.effect("refuses a body over the limit, and reads one at it", () => {
    const host = readerOver({
      "blog.example/at": serving(padded(maxFeedBytes)),
      "blog.example/over": serving(padded(maxFeedBytes + 1)),
    });
    return Effect.gen(function* () {
      assert.strictEqual((yield* reading("https://blog.example/at"))._tag, "Read");
      const overLimit = yield* reading("https://blog.example/over");
      assert.strictEqual(failureOf(overLimit), "tooLarge");
    }).pipe(Effect.provide(host.layer));
  });

  it.effect("expands no entity a DOCTYPE declares", () => {
    const host = readerOver({
      "blog.example/feed": serving(
        `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY a "Expanded"><!ENTITY b SYSTEM "file:///etc/passwd">]><rss version="2.0"><channel><title>&a;&b;</title></channel></rss>`,
      ),
    });
    return Effect.gen(function* () {
      const read = yield* reading("https://blog.example/feed");
      assert.strictEqual(failureOf(read), "notAFeed");
    }).pipe(Effect.provide(host.layer));
  });

  it.effect("tells what is not a feed from its content", () => {
    const host = readerOver({
      "blog.example/html": serving("<html><body>A page</body></html>", {
        "content-type": "application/rss+xml",
      }),
      "blog.example/json": serving('{"version":"1.0","items":[]}', {
        "content-type": "application/feed+json",
      }),
      "blog.example/jsonfeed": serving(
        '{"version":"https://jsonfeed.org/version/1.1","title":"T","items":[{"id":"1","content_text":"x"}]}',
        {
          "content-type": "text/plain",
        },
      ),
    });
    return Effect.gen(function* () {
      const html = yield* reading("https://blog.example/html");
      assert.strictEqual(failureOf(html), "notAFeed");
      const json = yield* reading("https://blog.example/json");
      assert.strictEqual(failureOf(json), "notAFeed");
      assert.strictEqual((yield* reading("https://blog.example/jsonfeed"))._tag, "Read");
    }).pipe(Effect.provide(host.layer));
  });

  it.effect("says what the host answered, and how long it asked to wait", () => {
    const host = readerOver({
      "blog.example/busy": answer(429, "", { "retry-after": "120" }),
      "blog.example/down": answer(503),
      "blog.example/forbidden": answer(403),
      "blog.example/gone": answer(410),
      "blog.example/broken": "broken",
    });
    return Effect.gen(function* () {
      const busy = yield* reading("https://blog.example/busy");
      assert.deepStrictEqual(busy, {
        _tag: "Failed",
        failure: "rateLimited",
        retryAfterMillis: 120_000,
      });
      const down = yield* reading("https://blog.example/down");
      assert.strictEqual(failureOf(down), "serverError");
      const missing = yield* reading("https://blog.example/missing");
      assert.strictEqual(failureOf(missing), "notFound");
      const gone = yield* reading("https://blog.example/gone");
      assert.strictEqual(failureOf(gone), "gone");
      const forbidden = yield* reading("https://blog.example/forbidden");
      assert.strictEqual(failureOf(forbidden), "unreachable");
      const broken = yield* reading("https://blog.example/broken");
      assert.strictEqual(failureOf(broken), "unreachable");
    }).pipe(Effect.provide(host.layer));
  });

  it.effect("gives up on a host that does not answer in time", () => {
    const host = readerOver({ "blog.example/slow": "never" });
    return Effect.gen(function* () {
      const fiber = yield* reading("https://blog.example/slow").pipe(Effect.forkChild);
      yield* TestClock.adjust("21 seconds");
      const result = yield* Fiber.join(fiber);
      assert.strictEqual(failureOf(result), "timeout");
    }).pipe(Effect.provide(host.layer));
  });
});

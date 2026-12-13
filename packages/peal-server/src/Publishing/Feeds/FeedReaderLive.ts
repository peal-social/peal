import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type { ReadFailure } from "peal-domain-publishing/Feeds/Entry";
import { type Answer as ReadAnswer, Reader } from "peal-domain-publishing/Feeds/Reader.external";
import * as Hashes from "../../Hashes.ts";
import type { OutboundRefused } from "../../Outbound/OutboundRefused.ts";
import { type OutboundTimedOut, PublicHttp } from "../../Outbound/PublicHttp.ts";
import type { Answer, TransportFailed } from "../../Outbound/Transport.ts";
import { publicUrlConfig } from "../../PublicUrl.ts";
import { textOf } from "./BodyText.ts";
import { feedReadTimeout, maxFeedBytes, maxRedirects, maxValidatorLength } from "./Limits.ts";
import { readFeed } from "./ReadFeed.ts";
import { retryAfterOf } from "./RetryAfter.ts";
import { storableLine } from "./StorableText.ts";

const redirects: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

// What a feed reader asks for, the formats Peal reads first.
const accept =
  "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.8";

type Failed = Extract<ReadAnswer, { readonly _tag: "Failed" }>;

const failed = (failure: ReadFailure, retryAfterMillis: number | null = null): Failed => ({
  _tag: "Failed",
  failure,
  retryAfterMillis,
});

// Why a request got no answer: the guard refused the host (a host inside,
// not HTTPS, Peal itself), its name does not resolve for now, or the
// connection or the time ran out.
const failureOf = (failure: OutboundRefused | TransportFailed | OutboundTimedOut): Failed =>
  Match.valueTags(failure, {
    OutboundRefused: (refused) =>
      failed(
        refused.reason === "unknownHost" || refused.reason === "lookupFailed"
          ? "unreachable"
          : "refused",
      ),
    OutboundTimedOut: () => failed("timeout"),
    TransportFailed: () => failed("unreachable"),
  });

// What a host's refusal means: wait as it asks, try later, or stop.
const statusFailure = (answer: Answer, now: DateTime.Utc): Failed => {
  const wait = Option.getOrNull(
    retryAfterOf(answer.headers, now).pipe(
      Option.map((duration) => Math.ceil(Duration.toMillis(duration))),
    ),
  );
  if (answer.status === 429) return failed("rateLimited", wait);
  if (answer.status >= 500) return failed("serverError", wait);
  if (answer.status === 404) return failed("notFound");
  return failed(answer.status === 410 ? "gone" : "unreachable");
};

const validatorOf = (answer: Answer, name: string): string | null =>
  Option.getOrNull(
    Option.fromUndefinedOr(answer.headers[name]).pipe(
      Option.map((value) => storableLine(value, maxValidatorLength)),
      Option.filter((value) => value.length > 0),
    ),
  );

const digestOf = (identity: string): Effect.Effect<string> => Hashes.sha256Hex(identity);

const hostOf = (address: string): string =>
  URL.canParse(address) ? new URL(address).host : "unparsable";

/**
 * The publishing model's `Reader` over the guarded public HTTP client:
 * each request, the three redirects it may follow included, is checked by
 * the outbound guard and sent to the address checked; it carries no
 * credential or trace context, names Peal's server as a feed reader
 * (`PUBLIC_URL`'s host), and sends back the last read's validators; the
 * answer is read up to a byte past `maxFeedBytes`; the whole read has
 * `feedReadTimeout`. RSS 2.0, Atom 1.0 or JSON Feed, told from the body.
 * The address is never logged or traced past its host. A read never fails:
 * what went wrong is its answer.
 */
export const FeedReaderLive = Reader.toLayer(
  Effect.gen(function* () {
    const http = yield* PublicHttp;
    const publicUrl = yield* publicUrlConfig;
    const userAgent = `Peal feed reader (+https://${new URL(publicUrl).host}/)`;

    const send = (url: URL, etag: string | null, lastModified: string | null) =>
      http.send({
        url,
        method: "GET",
        headers: {
          accept,
          "user-agent": userAgent,
          ...(etag === null ? {} : { "if-none-match": etag }),
          ...(lastModified === null ? {} : { "if-modified-since": lastModified }),
        },
        body: null,
        // One byte past the limit, so a longer answer is told from one exactly as long.
        maxBytes: maxFeedBytes + 1,
        timeout: feedReadTimeout,
      });

    // The answer at the end of the redirects, and the address it came from.
    const follow = (
      url: URL,
      etag: string | null,
      lastModified: string | null,
      followed: number,
    ): Effect.Effect<{ readonly answer: Answer; readonly url: URL }, Failed> =>
      send(url, etag, lastModified).pipe(
        Effect.mapError(failureOf),
        Effect.flatMap((answer) => {
          if (!redirects.has(answer.status)) return Effect.succeed({ answer, url });
          const location = answer.headers["location"];
          if (
            followed === maxRedirects ||
            location === undefined ||
            !URL.canParse(location, url.href)
          ) {
            return Effect.fail(failed("unreachable"));
          }
          return follow(new URL(location, url), etag, lastModified, followed + 1);
        }),
      );

    const reading = (address: string, etag: string | null, lastModified: string | null) =>
      Effect.gen(function* () {
        if (!URL.canParse(address)) return failed("refused");
        const { answer, url } = yield* follow(new URL(address), etag, lastModified, 0);
        if (answer.status === 304) return { _tag: "NotModified" } as const;
        if (answer.status !== 200) {
          const now = yield* DateTime.now;

          return statusFailure(answer, now);
        }

        if (answer.overflowed || answer.body.byteLength > maxFeedBytes) return failed("tooLarge");
        const feed = readFeed(textOf(answer.body), url.href);
        if (Option.isNone(feed)) return failed("notAFeed");
        return {
          _tag: "Read",
          title: Option.getOrNull(feed.value.title),
          etag: validatorOf(answer, "etag"),
          lastModified: validatorOf(answer, "last-modified"),
          items: yield* Effect.forEach(
            feed.value.items,
            (item) =>
              Effect.map(digestOf(item.identity), (digest) => ({
                digest,
                title: Option.getOrNull(item.title),
                link: Option.getOrNull(item.link),
                summary: Option.getOrNull(item.summary),
                picture: Option.getOrNull(item.picture),
                publishedAt: Option.getOrNull(item.publishedAt),
              })),
            { concurrency: "unbounded" },
          ),
        } as const;
      }).pipe(
        Effect.catch((failure: Failed) => Effect.succeed(failure)),
        Effect.timeoutOrElse({
          duration: feedReadTimeout,
          orElse: () => Effect.succeed(failed("timeout")),
        }),
        Effect.withTracerEnabled(false),
        Effect.annotateLogs({ feedHost: hostOf(address) }),
      );

    return {
      read: ({ address, etag, lastModified }) => reading(address, etag, lastModified),
    };
  }),
);

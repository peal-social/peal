import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { Option, Schema } from "effect";

import { projectToken, requestsFile } from "../../scripts/posthog.ts";
import { siteUrlFile } from "../../scripts/site.ts";

export const site = (): string => readFileSync(siteUrlFile, "utf-8").trim();

export const output = path.dirname(requestsFile);

export const visitorCookie = `ph_${projectToken}_posthog`;

const PropertiesSchema = Schema.Record(Schema.String, Schema.Json);

const EventSchema = Schema.Struct({
  distinct_id: Schema.optionalKey(Schema.String),
  event: Schema.String,
  properties: Schema.optionalKey(PropertiesSchema),
});

const RequestSchema = Schema.Struct({
  body: Schema.Json,
  headers: Schema.Array(Schema.String),
  path: Schema.String,
  query: Schema.String,
  warnings: Schema.Array(
    Schema.Struct({ event: Schema.String, type: Schema.String })
  ),
});

const decodeRequest = Schema.decodeUnknownSync(
  Schema.fromJsonString(RequestSchema)
);

const decodeList = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

const decodeBatch = Schema.decodeUnknownOption(
  Schema.Struct({ batch: Schema.Array(Schema.Json) })
);

const decodeEvent = Schema.decodeUnknownOption(EventSchema);

const decodeText = Schema.decodeUnknownOption(Schema.String);

export const textOf = (value: typeof Schema.Json.Type | undefined): string =>
  Option.getOrElse(decodeText(value), () => "");

export interface Received {
  readonly distinctId: string;
  readonly event: string;
  readonly headers: readonly string[];
  readonly line: number;
  readonly path: string;
  readonly properties: typeof PropertiesSchema.Type;
}

const eventsIn = (
  body: typeof Schema.Json.Type
): readonly (typeof Schema.Json.Type)[] =>
  decodeList(body).pipe(
    Option.orElse(() =>
      decodeBatch(body).pipe(Option.map(({ batch }) => batch))
    ),
    Option.getOrElse(() => [body])
  );

const received = (): readonly Received[] =>
  readFileSync(requestsFile, "utf-8")
    .split("\n")
    .filter((line) => line !== "")
    .flatMap((line, index) => {
      const request = decodeRequest(line);

      return eventsIn(request.body).flatMap((raw) =>
        Option.match(decodeEvent(raw), {
          onNone: () => [],
          onSome: (event) => {
            const properties = event.properties ?? {};

            return [
              {
                distinctId:
                  event.distinct_id ?? textOf(properties["distinct_id"]),
                event: event.event,
                headers: request.headers,
                line: index,
                path: request.path,
                properties,
              },
            ];
          },
        })
      );
    });

// What PostHog's ingestion would have dropped so far, with its warning:
// the stand-in drops it as PostHog does (scripts/posthog.ts).
export const ingestionWarnings = () =>
  readFileSync(requestsFile, "utf-8")
    .split("\n")
    .filter((line) => line !== "")
    .flatMap((line) => decodeRequest(line).warnings);

export const linesSoFar = (): number =>
  readFileSync(requestsFile, "utf-8")
    .split("\n")
    .filter((line) => line !== "").length;

// The site's own events, from a line on.
export const fromSite = (since: number) =>
  received().filter(
    (event) => event.line >= since && event.properties["source"] === "site"
  );

export const eventually = async (
  found: () => readonly Received[],
  what: string,
  attemptsLeft = 60
): Promise<readonly Received[]> => {
  const events = found();

  if (events.length > 0) {
    return events;
  }

  if (attemptsLeft === 0) {
    throw new Error(`The stand-in for PostHog never received ${what}`);
  }

  await sleep(500);

  return await eventually(found, what, attemptsLeft - 1);
};

export const pageViewOf = async (
  since: number,
  pathname: string,
  what: string
): Promise<Received> => {
  const views = await eventually(
    () =>
      fromSite(since).filter(
        (event) =>
          event.event === "$pageview" &&
          textOf(event.properties["$pathname"]) === pathname
      ),
    what
  );

  const [view] = views;

  if (view === undefined) {
    throw new Error(`No ${what}`);
  }

  return view;
};

export const StoredSchema = Schema.Array(Schema.String);

export const storedKeys =
  "[...Object.keys(localStorage), ...Object.keys(sessionStorage)]";

const BoxSchema = Schema.Struct({
  height: Schema.Number,
  innerHeight: Schema.Number,
  innerWidth: Schema.Number,
  top: Schema.Number,
  width: Schema.Number,
});

// The notice's box in the window.
export const noticeBox = async (browser: {
  readonly evaluate: (script: string) => Promise<typeof Schema.Json.Type>;
}) => {
  const box = await browser.evaluate(
    `(() => { const r = document.querySelector(".peal-consent").getBoundingClientRect(); return { height: r.height, innerHeight, innerWidth, top: r.top, width: r.width }; })()`
  );

  return Schema.decodeUnknownSync(BoxSchema)(box);
};

// The names of the browser's cookies.
export const cookieNames = async (browser: {
  readonly cookies: () => Promise<readonly { readonly name: string }[]>;
}): Promise<readonly string[]> => {
  const jar = await browser.cookies();

  return jar.map(({ name }) => name);
};

// Whether the browser comes to hold the visitor's cookie: the SDK loads
// once the page is idle and saves it a moment after opting in, later on
// a slow machine, so it is waited for, ten seconds at most.
export const holdsVisitor = async (
  browser: Parameters<typeof cookieNames>[0],
  attempts = 40
): Promise<boolean> => {
  const names = await cookieNames(browser);

  if (names.includes(visitorCookie) || attempts === 0) {
    return names.includes(visitorCookie);
  }

  await sleep(250);

  return await holdsVisitor(browser, attempts - 1);
};

// The notice's title, which names its region, in each language.
export const titles = {
  en: "Can we keep a cookie?",
  fr: "Un cookie, vous permettez\u202F?",
} as const;

// Where a journey keeps what it saw, for the reviewer.
export const keep = (from: string, name: string): void => {
  mkdirSync(output, { recursive: true });
  copyFileSync(from, path.join(output, name));
};

// The site's answer and PostHog's cookies, the app's session kept.
export const forgetSite = async (browser: {
  readonly clearCookies: (filter: { readonly name: RegExp }) => Promise<void>;
}): Promise<void> => {
  await browser.clearCookies({
    name: /^(?:peal\.consent|peal_site_consent|peal_site_retired|ph_|__ph)/u,
  });
};

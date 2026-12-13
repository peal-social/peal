/**
 * Drives the deployed stack over HTTP and checks every answer: sign two
 * people up and open their workspaces, issue a key, create links, follow
 * them as a browser and as a crawler, read the clicks and the report,
 * change the default with and without the permission, read the audit logs,
 * and turn a link off and on as staff. `bun scripts/drive.ts <url>` (or
 * `PEAL_URL`): the App stack's `url` output, or `bun run dev`'s
 * http://localhost:8787 by default. Staff are Better Auth admins, whom no
 * route makes: the staff checks run when `PEAL_STAFF_COOKIE` holds a staff
 * session's cookie, and are skipped otherwise. Exits 1 if a check failed.
 * Synthetic ids and made-up accounts only.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Formatter from "effect/Formatter";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { issueKey, openWorkspace, originOf } from "./accounts.ts";

// Bun runs it; the package carries no Node or Bun types.
declare const process: {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  exitCode: number | undefined;
};

const url = process.argv[2] ?? process.env["PEAL_URL"] ?? "http://localhost:8787";
const staffCookie = process.env["PEAL_STAFF_COOKIE"];
const browser = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Safari/605.1.15",
};
const crawler = {
  "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
};

let failures = 0;
const check = <T>(name: string, ok: boolean, detail?: T) =>
  Effect.suspend(() => {
    if (!ok) failures += 1;
    return Console.log(
      `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${Formatter.formatJson(detail)}`}`,
    );
  });

const JsonText = Schema.fromJsonString(Schema.Json);

const call = <T>(
  method: "GET" | "POST" | "PUT",
  path: string,
  headers: Record<string, string> = {},
  body?: T,
) =>
  Effect.gen(function* () {
    const request = HttpClientRequest.make(method)(`${url}${path}`, { headers });
    const response = yield* HttpClient.execute(
      body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, body),
    );
    const text = yield* response.text;
    // Read as anything: the checks look into it as they please; a body that is no JSON stays text.
    const json: any =
      text === ""
        ? null
        : yield* Schema.decodeEffect(JsonText)(text).pipe(Effect.orElseSucceed(() => text));

    return { status: response.status, location: response.headers["location"] ?? null, json };
  }).pipe(
    // Redirects are answers to check, never followed.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  );

const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean, tries = 50) =>
  Effect.gen(function* () {
    let last = yield* read;
    for (let i = 0; i < tries && !done(last); i++) {
      yield* Effect.sleep("100 millis");
      last = yield* read;
    }

    return last;
  });

const destinations = ["https://example.com/article", "https://example.org/other"];

Effect.gen(function* () {
  const run = `drive-${yield* Clock.currentTimeMillis}`;
  const workspaceId = `ws-${run}`;

  const owner = yield* openWorkspace(url, `owner-${run}`, workspaceId);
  const admin = owner.headers;
  const stranger = (yield* openWorkspace(url, `stranger-${run}`, `${workspaceId}-other`)).headers;
  // A key holding post:read alone, as a member who may read but not decide.
  const viewer = {
    authorization: `Bearer ${yield* issueKey(url, owner, "Viewer", ["post:read"])}`,
  };

  const now = yield* DateTime.now;
  const today = DateTime.formatIsoDateUtc(now);

  const createBody = {
    workspaceId,
    socialAccountId: "ch-1",
    postId: "post-1",
    targetId: `target-${run}`,
    part: 0,
    destinations,
  };

  // Create, and create again: the same addresses.
  const created = yield* call("POST", "/test/create", {}, createBody);
  yield* check(
    "create answers two short addresses",
    created.status === 200 && created.json.addresses.length === 2,
    created,
  );
  const [first, second] = created.json.addresses as [string, string];
  const code = first.slice(first.lastIndexOf("/") + 1);
  const again = yield* call("POST", "/test/create", {}, createBody);
  yield* check(
    "issuing again answers the same addresses",
    Equal.equals(again.json?.addresses, created.json.addresses),
    again,
  );
  yield* check("each destination has its own code", first !== second, created.json);

  // Follow as a browser and as a crawler: both redirected, one counted.
  const human = yield* call("GET", `/l/${code}`, browser);
  yield* check(
    "a browser is redirected to the destination",
    human.status === 302 && human.location === destinations[0],
    human,
  );
  const bot = yield* call("GET", `/l/${code}`, crawler);
  yield* check(
    "a crawler is redirected too",
    bot.status === 302 && bot.location === destinations[0],
    bot,
  );
  yield* check(
    "an unknown code is 404",
    (yield* call("GET", "/l/Zzz0000", browser)).status === 404,
  );

  // The clicks: one counted visit, today.
  const one = yield* eventually(
    call("GET", `/api/v1/links/${code}?from=${today}&to=${today}`, admin),
    (r) => r.json?.days?.[0]?.clicks === 1,
  );
  yield* check(
    "the link's days count the browser only",
    one.status === 200 && one.json.days[0].clicks === 1 && one.json.link.clicks === 1,
    one,
  );
  yield* check(
    "the link is identified by its code",
    one.json?.link?.code === code && one.json?.link?.id === undefined,
    one.json?.link,
  );
  yield* check(
    "another workspace's member gets 404",
    (yield* call("GET", `/api/v1/links/${code}`, stranger)).status === 404,
  );
  yield* check(
    "a member without analytics:read gets 403",
    (yield* call("GET", `/api/v1/links/${code}`, viewer)).status === 403,
  );
  yield* check(
    "no credential gets 401",
    (yield* call("GET", `/api/v1/links/${code}`)).status === 401,
  );

  // The report, from the Postgres index.
  const reportStarted = yield* Clock.currentTimeMillis;
  const report = yield* eventually(
    call("GET", "/api/v1/links", admin),
    (r) =>
      r.json?.items?.length === 2 &&
      r.json.items.some((item: any) => item.code === code && item.clicks === 1),
    300,
  );
  yield* Console.log(
    `     the projection reached the report after ${(yield* Clock.currentTimeMillis) - reportStarted} ms`,
  );
  yield* check(
    "the report lists both links with their clicks",
    report.status === 200 && report.json.items.length === 2,
    report,
  );
  const page = yield* call("GET", "/api/v1/links?limit=1", admin);
  yield* check(
    "a page of one has a cursor",
    page.json?.items?.length === 1 && Predicate.isString(page.json.nextCursor),
    page.json,
  );
  const next = yield* call(
    "GET",
    `/api/v1/links?limit=1&cursor=${encodeURIComponent(page.json?.nextCursor ?? "")}`,
    admin,
  );
  yield* check(
    "the cursor gives the other link",
    next.json?.items?.length === 1 &&
      next.json.items[0].code !== page.json.items[0].code &&
      next.json.nextCursor === null,
    next.json,
  );
  yield* check(
    "a bad range is 400",
    (yield* call("GET", "/api/v1/links?from=2026-11-20&to=2026-11-19", admin)).status === 400,
  );

  // The default: refused without organization:update, set with it.
  const refused = yield* call("PUT", "/api/v1/links/settings", viewer, { byDefault: true });
  yield* check(
    "a viewer may not set the default",
    refused.status === 403 && refused.json?.reason === "missingPermission",
    refused,
  );
  const set = yield* call("PUT", "/api/v1/links/settings", admin, { byDefault: true });
  yield* check("an admin sets the default", set.status === 200 && set.json.byDefault === true, set);
  const read = yield* call("GET", "/api/v1/links/status", viewer);
  yield* check(
    "the status reads it back",
    read.status === 200 && read.json.byDefault === true,
    read,
  );

  // The audit logs: both settings changes, the refused one and the one that
  // went through, newest first, as having come through the public API; only
  // the owner reads them.
  // The workspace's own creation and its key are in the log too: only the
  // short links' entries are read here.
  const settingsChanges = (json: any): any[] =>
    (json?.items ?? []).filter(
      (item: any) => Predicate.isString(item.action) && item.action.startsWith("shortLinks."),
    );
  const logStarted = yield* Clock.currentTimeMillis;
  const log = yield* eventually(
    call("GET", "/api/v1/audit-logs", admin),
    (r) => settingsChanges(r.json).length === 2,
    300,
  );
  yield* Console.log(
    `     the projection reached the audit logs after ${(yield* Clock.currentTimeMillis) - logStarted} ms`,
  );
  const changes = settingsChanges(log.json);
  yield* check(
    "the audit logs keep both settings changes, newest first",
    log.status === 200 &&
      changes.length === 2 &&
      changes[0]?.action === "shortLinks.chooseDefault" &&
      changes[0]?.result === "success" &&
      changes[0]?.surface === "api" &&
      changes[1]?.result === "failure" &&
      changes[1]?.reason === "MissingPermission",
    log.json,
  );
  yield* check(
    "the audit log names who did it",
    changes[0]?.actor?.type === "user" && changes[0]?.actor?.id === owner.userId,
    changes[0]?.actor,
  );
  yield* check(
    "a member without audit-logs:read may not read them",
    (yield* call("GET", "/api/v1/audit-logs", viewer)).status === 403,
  );
  yield* check(
    "another workspace's owner sees none of them",
    (yield* call("GET", "/api/v1/audit-logs", stranger)).json?.items?.length === 0,
  );

  // Staff turn the link off, then on again.
  const memberTries = yield* call("POST", "/staff/short-links/DisableLink", admin, {
    input: { code },
  });
  yield* check(
    "a member may not turn a link off",
    memberTries.status === 403 && memberTries.json?._tag === "StaffOnly",
    memberTries,
  );
  if (staffCookie === undefined) {
    yield* Console.log("skip staff turning the link off and on: PEAL_STAFF_COOKIE is unset");
  } else {
    const staff = { cookie: staffCookie, origin: originOf(url) };
    const off = yield* call("POST", "/staff/short-links/DisableLink", staff, {
      input: { code },
      consistency: "strong",
    });
    yield* check("staff turn it off", off.status === 200, off);
    yield* check(
      "a link turned off is 410",
      (yield* call("GET", `/l/${code}`, browser)).status === 410,
    );
    const on = yield* call("POST", "/staff/short-links/EnableLink", staff, {
      input: { code },
      consistency: "strong",
    });
    yield* check("staff turn it on again", on.status === 200, on);
    yield* check("it redirects again", (yield* call("GET", `/l/${code}`, browser)).status === 302);
    const back = yield* eventually(
      call("GET", `/api/v1/links/${code}?from=${today}&to=${today}`, admin),
      (r) => r.json?.days?.[0]?.clicks === 2,
    );
    yield* check(
      "the visit after it is on again counts; the 410 did not",
      back.json?.days?.[0]?.clicks === 2,
      back.json,
    );
  }

  yield* Console.log(failures === 0 ? "all checks passed" : `${failures} checks failed`);
  if (failures !== 0) process.exitCode = 1;
}).pipe(Effect.provide(FetchHttpClient.layer), NodeRuntime.runMain);

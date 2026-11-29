/**
 * Drives the deployed stack over HTTP and checks every answer: issue links,
 * follow them as a browser and as a crawler, read the clicks and the report,
 * change the default with and without the permission, turn a link off and
 * on as staff. `bun scripts/drive.ts [url]`, default http://localhost:8080.
 * Exits 1 on the first failed check. Synthetic ids only.
 */
// Bun runs it; the package carries no Node or Bun types.
declare const process: { readonly argv: ReadonlyArray<string>; exit(code: number): never };

const url = process.argv[2] ?? "http://localhost:8080";
const run = `drive-${Date.now()}`;
const workspaceId = `ws-${run}`;

const actor = (value: object) => ({ "x-peal-actor": JSON.stringify(value) });
const admin = actor({
  _tag: "Member",
  userId: "user-admin",
  workspaceId,
  permissions: ["post:read", "organization:update", "analytics:read", "audit-logs:read"],
});
const viewer = actor({ _tag: "Member", userId: "user-viewer", workspaceId, permissions: ["post:read"] });
const stranger = actor({
  _tag: "Member",
  userId: "user-stranger",
  workspaceId: `${workspaceId}-other`,
  permissions: ["analytics:read", "audit-logs:read"],
});
const staff = actor({ _tag: "Staff", staffId: "staff-synthetic" });
const browser = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Safari/605.1.15" };
const crawler = { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" };

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(detail)}`}`);
  if (!ok) failures += 1;
};

const call = async (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) => {
  const response = await fetch(`${url}${path}`, {
    method,
    redirect: "manual",
    headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = text === "" ? null : JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: response.status, location: response.headers.get("location"), json };
};

const eventually = async <A>(read: () => Promise<A>, done: (a: A) => boolean, tries = 50) => {
  let last = await read();
  for (let i = 0; i < tries && !done(last); i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    last = await read();
  }
  return last;
};

const today = new Date().toISOString().slice(0, 10);
const destinations = ["https://example.com/article", "https://example.org/other"];
const issueBody = { workspaceId, channelId: "ch-1", postId: "post-1", targetId: `target-${run}`, part: 0, destinations };

// Issue, and issue again: the same addresses.
const issued = await call("POST", "/test/issue", {}, issueBody);
check("issue answers two short addresses", issued.status === 200 && issued.json.addresses.length === 2, issued);
const [first, second] = issued.json.addresses as [string, string];
const code = first.slice(first.lastIndexOf("/") + 1);
const again = await call("POST", "/test/issue", {}, issueBody);
check("issuing again answers the same addresses", JSON.stringify(again.json?.addresses) === JSON.stringify(issued.json.addresses), again);
check("each destination has its own code", first !== second, issued.json);

// Follow as a browser and as a crawler: both redirected, one counted.
const human = await call("GET", `/l/${code}`, browser);
check("a browser is redirected to the destination", human.status === 302 && human.location === destinations[0], human);
const bot = await call("GET", `/l/${code}`, crawler);
check("a crawler is redirected too", bot.status === 302 && bot.location === destinations[0], bot);
check("an unknown code is 404", (await call("GET", "/l/Zzz0000", browser)).status === 404);

// The clicks: one counted visit, today.
const one = await eventually(
  () => call("GET", `/api/v1/links/${code}?from=${today}&to=${today}`, admin),
  (r) => r.json?.days?.[0]?.clicks === 1,
);
check("the link's days count the browser only", one.status === 200 && one.json.days[0].clicks === 1 && one.json.link.clicks === 1, one);
check("the link is identified by its code", one.json?.link?.code === code && one.json?.link?.id === undefined, one.json?.link);
check("another workspace's member gets 404", (await call("GET", `/api/v1/links/${code}`, stranger)).status === 404);
check("a member without analytics:read gets 403", (await call("GET", `/api/v1/links/${code}`, viewer)).status === 403);
check("no credential gets 401", (await call("GET", `/api/v1/links/${code}`)).status === 401);

// The report, from the Postgres index.
const reportStarted = Date.now();
const report = await eventually(
  () => call("GET", "/api/v1/links", admin),
  (r) => r.json?.items?.length === 2 && r.json.items.some((item: any) => item.code === code && item.clicks === 1),
  300,
);
console.log(`     the projection reached the report after ${Date.now() - reportStarted} ms`);
check("the report lists both links with their clicks", report.status === 200 && report.json.items.length === 2, report);
const page = await call("GET", "/api/v1/links?limit=1", admin);
check("a page of one has a cursor", page.json?.items?.length === 1 && typeof page.json.nextCursor === "string", page.json);
const next = await call("GET", `/api/v1/links?limit=1&cursor=${encodeURIComponent(page.json?.nextCursor ?? "")}`, admin);
check("the cursor gives the other link", next.json?.items?.length === 1 && next.json.items[0].code !== page.json.items[0].code && next.json.nextCursor === null, next.json);
check("a bad range is 400", (await call("GET", "/api/v1/links?from=2026-11-20&to=2026-11-19", admin)).status === 400);

// The default: refused without organization:update, set with it.
const refused = await call("PUT", "/api/v1/links/settings", viewer, { byDefault: true });
check("a viewer may not set the default", refused.status === 403 && refused.json?.reason === "missingPermission", refused);
const set = await call("PUT", "/api/v1/links/settings", admin, { byDefault: true });
check("an admin sets the default", set.status === 200 && set.json.byDefault === true, set);
const read = await call("GET", "/api/v1/links/status", viewer);
check("the status reads it back", read.status === 200 && read.json.byDefault === true, read);

// The audit logs: both settings changes, the refused one and the one that
// went through, newest first, as having come through the public API; only
// the owner reads them.
const logStarted = Date.now();
const log = await eventually(
  () => call("GET", "/api/v1/audit-logs", admin),
  (r) => r.json?.items?.length === 2,
  300,
);
console.log(`     the projection reached the audit logs after ${Date.now() - logStarted} ms`);
check(
  "the audit logs keep both settings changes, newest first",
  log.status === 200 &&
    log.json.items[0]?.operation === "shortlinks.ChooseShortLinkDefault" &&
    log.json.items[0]?.outcome === "succeeded" &&
    log.json.items[0]?.surface === "api" &&
    log.json.items[1]?.outcome === "MissingPermission",
  log.json,
);
check("the audit log names who did it", log.json?.items?.[0]?.actor?.userId === "user-admin", log.json?.items?.[0]?.actor);
check("a member without audit-logs:read may not read them", (await call("GET", "/api/v1/audit-logs", viewer)).status === 403);
check(
  "another workspace's owner sees none of them",
  (await call("GET", "/api/v1/audit-logs", stranger)).json?.items?.length === 0,
);

// Staff turn the link off, then on again.
const memberTries = await call("POST", "/staff/shortlinks/DisableShortLink", admin, { input: { code } });
check("a member may not turn a link off", memberTries.status === 403 && memberTries.json?._tag === "StaffOnly", memberTries);
const off = await call("POST", "/staff/shortlinks/DisableShortLink", staff, { input: { code }, consistency: "strong" });
check("staff turn it off", off.status === 200, off);
check("a link turned off is 410", (await call("GET", `/l/${code}`, browser)).status === 410);
const on = await call("POST", "/staff/shortlinks/EnableShortLink", staff, { input: { code }, consistency: "strong" });
check("staff turn it on again", on.status === 200, on);
check("it redirects again", (await call("GET", `/l/${code}`, browser)).status === 302);
const back = await eventually(
  () => call("GET", `/api/v1/links/${code}?from=${today}&to=${today}`, admin),
  (r) => r.json?.days?.[0]?.clicks === 2,
);
check("the visit after it is on again counts; the 410 did not", back.json?.days?.[0]?.clicks === 2, back.json);

console.log(failures === 0 ? "all checks passed" : `${failures} checks failed`);
process.exit(failures === 0 ? 0 : 1);
export {};

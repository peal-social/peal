// Upgraded k6 CSV analyzer: breaks any k6 `--out csv=<file>` run into
// time windows showing served req/s, p50/p95/p99/max latency, status taxonomy
// (2xx/3xx/4xx/429/5xx/timeout), dropped_iterations, and per-route latency.
//
//   bun scripts/summary.ts .local/run.csv [windowSeconds=30]
import { readFileSync } from "node:fs";

const [file = "", windowArgument = "30"] = process.argv.slice(2);
if (file === "") {
  console.error("Usage: bun scripts/summary.ts <k6-output.csv> [windowSeconds]");
  process.exit(1);
}

const windowSeconds = Number(windowArgument);
const raw = readFileSync(file, "utf-8").trim();
if (raw === "") {
  console.error("CSV file is empty.");
  process.exit(1);
}

// Parse CSV lines handling quoted fields (k6 quotes extra_tags or URLs with commas).
const parseCsvLine = (line: string): string[] => {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
};

const lines = raw.split("\n");
const header = parseCsvLine(lines[0] ?? "");
const col = (name: string) => header.indexOf(name);

const idxMetric = col("metric_name");
const idxTimestamp = col("timestamp");
const idxValue = col("metric_value");
const idxStatus = col("status");
const idxName = col("name");

interface RequestSample {
  readonly at: number;
  readonly duration: number;
  readonly status: string;
  readonly route: string;
}

const requests: RequestSample[] = [];
let droppedIterations = 0;

for (let i = 1; i < lines.length; i += 1) {
  const line = lines[i];
  if (line === undefined || line === "") continue;
  const cells = parseCsvLine(line);
  const metric = cells[idxMetric];
  if (metric === "dropped_iterations") {
    droppedIterations += Number(cells[idxValue] ?? "0");
    continue;
  }
  if (metric !== "http_req_duration") continue;
  requests.push({
    at: Number(cells[idxTimestamp] ?? "0"),
    duration: Number(cells[idxValue] ?? "0"),
    route: cells[idxName] ?? "unknown",
    status: cells[idxStatus] ?? "",
  });
}

if (requests.length === 0) {
  console.log(`No http_req_duration rows found (dropped_iterations=${droppedIterations}).`);
  process.exit(0);
}

let start = Number.POSITIVE_INFINITY;
let end = Number.NEGATIVE_INFINITY;
for (const req of requests) {
  if (req.at < start) start = req.at;
  if (req.at > end) end = req.at;
}

const pct = (sorted: readonly number[], share: number): number =>
  Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0);

const windows = new Map<number, RequestSample[]>();
const byRoute = new Map<string, RequestSample[]>();

for (const req of requests) {
  const bucket = Math.floor((req.at - start) / windowSeconds);
  const list = windows.get(bucket);
  if (list === undefined) {
    windows.set(bucket, [req]);
  } else {
    list.push(req);
  }

  const routeList = byRoute.get(req.route);
  if (routeList === undefined) {
    byRoute.set(req.route, [req]);
  } else {
    routeList.push(req);
  }
}

const totalDuration = Math.max(1, end - start);
const countBy = (list: readonly RequestSample[]) => {
  let s2xx = 0;
  let s3xx = 0;
  let s429 = 0;
  let s4xx = 0;
  let s5xx = 0;
  let s0 = 0;
  for (const r of list) {
    if (r.status === "0" || r.status === "") s0 += 1;
    else if (r.status === "429") s429 += 1;
    else if (r.status.startsWith("2")) s2xx += 1;
    else if (r.status.startsWith("3")) s3xx += 1;
    else if (r.status.startsWith("4")) s4xx += 1;
    else if (r.status.startsWith("5")) s5xx += 1;
  }
  return { s0, s2xx, s3xx, s429, s4xx, s5xx };
};

console.log(
  `Run window: ${new Date(start * 1000).toISOString()} -> ${new Date(end * 1000).toISOString()} (${totalDuration}s) | total=${requests.length} (${(requests.length / totalDuration).toFixed(1)} req/s) | dropped_iterations=${droppedIterations}`,
);
console.log("");
console.log("window    req/s    p50     p95     p99     max     2xx/3xx   4xx   429   5xx  timeout");

for (const [index, list] of [...windows].toSorted(([a], [b]) => a - b)) {
  const sorted = list.map((r) => r.duration).toSorted((a, b) => a - b);
  const c = countBy(list);
  console.log(
    [
      `${index * windowSeconds}s`.padEnd(8),
      (list.length / windowSeconds).toFixed(1).padStart(7),
      `${pct(sorted, 0.5)}ms`.padStart(7),
      `${pct(sorted, 0.95)}ms`.padStart(7),
      `${pct(sorted, 0.99)}ms`.padStart(7),
      `${Math.round(sorted[sorted.length - 1] ?? 0)}ms`.padStart(7),
      String(c.s2xx + c.s3xx).padStart(10),
      String(c.s4xx).padStart(6),
      String(c.s429).padStart(6),
      String(c.s5xx).padStart(6),
      String(c.s0).padStart(8),
    ].join(" "),
  );
}

console.log("");
console.log("route                              count     p50     p95     p99     max    5xx   429   t/o");
for (const [route, list] of [...byRoute].toSorted(([, a], [, b]) => b.length - a.length)) {
  const sorted = list.map((r) => r.duration).toSorted((a, b) => a - b);
  const c = countBy(list);
  console.log(
    [
      route.slice(0, 34).padEnd(34),
      String(list.length).padStart(6),
      `${pct(sorted, 0.5)}ms`.padStart(7),
      `${pct(sorted, 0.95)}ms`.padStart(7),
      `${pct(sorted, 0.99)}ms`.padStart(7),
      `${Math.round(sorted[sorted.length - 1] ?? 0)}ms`.padStart(7),
      String(c.s5xx).padStart(6),
      String(c.s429).padStart(6),
      String(c.s0).padStart(5),
    ].join(" "),
  );
}

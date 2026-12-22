import { afterAll, beforeAll, expect, it } from "bun:test";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Browser } from "playwright-core";
import { chromium } from "playwright-core";

const appRoot = path.resolve(import.meta.dirname, "../../app");
const RELAY = "/pulse/site/e";
const SENTINEL = "replay-sentinel";

const CHROME_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

const page = `<!doctype html><title>Publish</title><style>.layout-kept{color:red}</style>
<h1 class="layout-kept">LEAK_heading</h1>
<button id="btn" aria-label="LEAK_aria" title="LEAK_title">LEAK_button</button>
<img alt="LEAK_alt" src="/LEAK_src.png">
<a href="/review/LEAK_token">LEAK_link</a>
<textarea id="draft" placeholder="LEAK_placeholder">LEAK_textarea</textarea>
<input value="LEAK_input"><input type="submit" value="LEAK_submit">
<select><option value="LEAK_value">LEAK_option</option></select>
<div id="editor" contenteditable>LEAK_editable</div>
<script type="module" src="/entry.js"></script>`;

const entry = `
import { configurePostHog, startPostHog } from ${JSON.stringify(path.join(appRoot, "src/telemetry/PostHogClient.ts"))};
configurePostHog({ apiKey: "phc_synthetic_replay" });
globalThis.replayStarted = startPostHog();`;

const isJsonArray = Schema.is(Schema.Array(Schema.Json));
const isJsonRecord = Schema.is(Schema.Record(Schema.String, Schema.Json));
const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** Expands the gzip strings posthog-js nests inside snapshot payloads. */
const expand = (value: Schema.Json): Schema.Json => {
  if (Predicate.isString(value)) {
    return value.startsWith("\u001F\u008B")
      ? expand(parseJson(gunzipSync(Buffer.from(value, "latin1")).toString()))
      : value;
  }

  if (isJsonArray(value)) {
    return value.map((item) => expand(item));
  }

  return isJsonRecord(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, expand(item)])
      )
    : value;
};

const uploads: string[] = [];
const sentinelUploaded = Promise.withResolvers<undefined>();
let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: ["/replay-entry.ts"],
    files: { "/replay-entry.ts": entry },
    target: "browser",
  });

  const bundle = await built.outputs[0]?.text();
  server = Bun.serve({
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      const js = { headers: { "content-type": "text/javascript" } };

      if (request.method === "POST") {
        const raw = Buffer.from(await request.arrayBuffer());
        const text = (raw[0] === 0x1f ? gunzipSync(raw) : raw).toString();
        const upload = JSON.stringify(expand(parseJson(text)));
        uploads.push(upload);

        if (upload.includes(SENTINEL)) {
          sentinelUploaded.resolve(undefined);
        }

        return Response.json({ status: 1 });
      }

      if (pathname === "/") {
        return new Response(page, { headers: { "content-type": "text/html" } });
      }

      if (pathname === "/entry.js") {
        return new Response(bundle, js);
      }

      if (pathname.startsWith(`${RELAY}/static/`)) {
        return new Response(
          Bun.file(
            path.join(
              appRoot,
              "node_modules/posthog-js/dist",
              path.basename(pathname)
            )
          ),
          js
        );
      }

      // The project settings ask for less masking and more capture: Peal's config must win.
      return pathname.startsWith(`${RELAY}/array/`)
        ? Response.json({
            autocapture_opt_out: false,
            sessionRecording: {
              consoleLogRecordingEnabled: true,
              endpoint: "/s/",
              masking: { maskAllInputs: false },
              scriptConfig: { script: "lazy-recorder" },
            },
          })
        : new Response(null, { status: 404 });
    },
    port: 0,
  });
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  await server.stop(true);
});

it("uploads layout and clicks but no text, attributes, media, or console output", async () => {
  const context = await browser.newContext({ userAgent: CHROME_UA });
  // posthog-js drops events from automated browsers, so hide the three signals it reads.
  await context.addInitScript(`
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    Object.defineProperty(navigator, "userAgentData", { get: () => undefined });
  `);
  const tab = await context.newPage();
  await tab.goto(server.url.href);
  expect(await tab.evaluate("globalThis.replayStarted")).toBe(true);
  await tab.waitForFunction(
    "performance.getEntriesByType('resource').some((r) => r.name.includes('lazy-recorder'))"
  );
  await tab.waitForTimeout(500);

  await tab.evaluate(`{
    const added = document.createElement("p");
    added.textContent = "LEAK_added";
    added.setAttribute("aria-label", "LEAK_added_aria");
    document.body.append(added);
    console.log("LEAK_console");
  }`);
  await tab.click("#btn");
  await tab.fill("#draft", "LEAK_typed");
  await tab.click("#editor");
  await tab.keyboard.type("LEAK_edited");
  await tab.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<i class="${SENTINEL}"></i>')`
  );

  // The recording has caught up with every action above once the sentinel arrives.
  await sentinelUploaded.promise;

  const recorded = uploads.join("\n");
  expect(recorded).toContain("layout-kept");
  expect(recorded).toContain('"event":"$autocapture"');
  expect(
    [...new Set(recorded.match(/LEAK_[a-z_]+/gu))].toSorted()
  ).toStrictEqual([]);
}, 30_000);

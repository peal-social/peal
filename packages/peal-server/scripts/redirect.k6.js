import { check } from "k6";
// The redirect, the hot path: create LINKS links, then follow them at RATE
// requests a second for DURATION, as a browser, so every visit counts.
//
//   k6 run -e RUN=a1 -e RATE=100 -e DURATION=60s scripts/redirect.k6.js
//
// Each run creates its links in a workspace of its own (`ws-load-<RUN>`), so
// the clicks it sent can be read back from that workspace alone. Synthetic ids only.
import http from "k6/http";
import { Counter } from "k6/metrics";

const url = __ENV.URL || "http://localhost:8080";
const run = __ENV.RUN || `${Date.now()}`;
const rate = Number(__ENV.RATE || 100);
const links = Number(__ENV.LINKS || 200);
const workspaceId = `ws-load-${run}`;

const redirected = new Counter("redirected");

export const options = {
  setupTimeout: "300s",
  scenarios: {
    follow: {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "1s",
      duration: __ENV.DURATION || "60s",
      preAllocatedVUs: 50,
      maxVUs: 200,
    },
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

export function setup() {
  const codes = [];
  // Ten destinations a request, as a post's part holds a few links.
  for (let batch = 0; batch < links / 10; batch++) {
    const destinations = Array.from(
      { length: 10 },
      (_, i) => `https://example.com/${run}/${batch}/${i}`,
    );
    const response = http.post(
      `${url}/test/create`,
      JSON.stringify({
        workspaceId,
        socialAccountId: "ch-load",
        postId: `post-${batch}`,
        targetId: `target-${run}-${batch}`,
        part: 0,
        destinations,
      }),
      { headers: { "content-type": "application/json" }, timeout: "60s" },
    );
    if (response.status !== 200)
      throw new Error(`create failed: ${response.status} ${response.body}`);
    for (const address of response.json("addresses"))
      codes.push(address.slice(address.lastIndexOf("/") + 1));
  }
  return { codes };
}

export default function (data) {
  const code = data.codes[Math.floor(Math.random() * data.codes.length)];
  const response = http.get(`${url}/l/${code}`, {
    redirects: 0,
    headers: {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Safari/605.1.15",
    },
  });
  const ok = check(response, { 302: (r) => r.status === 302 });
  if (ok) redirected.add(1);
}

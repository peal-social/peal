// Open-model edge, SSR, short-link, and unauthenticated API load test for Peal.
// Exercises every public surface through Cloudflare Proxy -> Cloudflare Tunnel:
// - app.peal.social/login (Next/Effect UI SSR -> peal-web)
// - peal.social/ & /en/platform-specs (nginx static -> site)
// - peal.social/blog (Astro SSR + Postgres -> blog)
// - docs.peal.social/ (Docs server -> docsServer)
// - peal.link/0000000 (short-link redirect/lookup hot path -> peal-api, untraced)
// - app.peal.social/api/ready (untraced readiness probe -> peal-api)
// - app.peal.social/api/sign-in-settings (DB-backed auth settings -> peal-api)
// - app.peal.social/api/v1/openapi.json (large JSON response -> peal-api)
//
// Usage:
//   PROFILE=steps RATE_STEP=25 STEPS=6 STEP_DURATION=45s k6 run k6/edge-ssr.ts
import http from "k6/http";
import { Trend } from "k6/metrics";
import type { Options } from "k6/options";

import {
  baseHeaders,
  buildStages,
  loadTargets,
  recordOutcome,
} from "./lib/common.ts";

const targets = loadTargets();
const profile = __ENV["PROFILE"] ?? "baseline";
const runTag = __ENV["RUN_TAG"] ?? `edge-${Date.now()}`;
const shortCode = __ENV["SHORT_CODE"] ?? "0000000";
const shortCodeExpected = shortCode === "0000000" ? [404] : [302];
const surface = __ENV["SURFACE"] ?? "mix";
const skipOpenApi = __ENV["SKIP_OPENAPI"] === "1";

const preAllocatedVUs = Number(__ENV["PRE_VUS"] ?? "100");
const maxVUs = Number(__ENV["MAX_VUS"] ?? "800");

export const options: Options = {
  scenarios: {
    edge: {
      executor: "ramping-arrival-rate",
      maxVUs,
      preAllocatedVUs,
      stages: buildStages(profile),
      startRate: Number(__ENV["START_RATE"] ?? "5"),
      timeUnit: "1s",
    },
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    "checks{kind:no5xx}": ["rate>0.9995"],
    http_req_duration: ["p(95)<2000"],
    peal_server_errors: ["count==0"],
  },
};

const trends = {
  apiOpenApi: new Trend("t_api_openapi", true),
  apiReady: new Trend("t_api_ready", true),
  apiSignInSettings: new Trend("t_api_sign_in_settings", true),
  blog: new Trend("t_blog_ssr", true),
  docs: new Trend("t_docs_ssr", true),
  shortLink: new Trend("t_short_link", true),
  siteHome: new Trend("t_site_home", true),
  siteSpecs: new Trend("t_site_specs", true),
  webLogin: new Trend("t_web_login_ssr", true),
};

const headers = baseHeaders(runTag);

const hitShortLink = () => {
  const response = http.get(`${targets.shortLinkBase}/${shortCode}`, {
    headers: {
      ...headers,
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Safari/605.1.15",
    },
    redirects: 0,
    tags: { name: "GET peal.link/:code" },
  });
  recordOutcome(response, "short_link", trends.shortLink, shortCodeExpected);
};

const hitWebLogin = () => {
  const response = http.get(`${targets.apiBase}/login`, {
    headers,
    redirects: 0,
    tags: { name: "GET app/login" },
  });
  recordOutcome(response, "web_login", trends.webLogin, [200, 302, 307]);
};

const hitBlog = () => {
  const response = http.get(`${targets.siteBase}/blog`, {
    headers,
    redirects: 2,
    tags: { name: "GET site/blog" },
  });
  recordOutcome(response, "blog", trends.blog, [200]);
};

const hitDocs = () => {
  const response = http.get(`${targets.docsBase}/`, {
    headers,
    redirects: 2,
    tags: { name: "GET docs/" },
  });
  recordOutcome(response, "docs", trends.docs, [200]);
};

export default function edgeSsr() {
  if (surface === "shortlink") {
    hitShortLink();
    return;
  }
  if (surface === "web") {
    hitWebLogin();
    return;
  }
  if (surface === "blog") {
    hitBlog();
    return;
  }
  if (surface === "docs") {
    hitDocs();
    return;
  }

  const roll = Math.random();

  if (roll < 0.25) {
    hitShortLink();
  } else if (roll < 0.45) {
    hitWebLogin();
  } else if (roll < 0.58) {
    const response = http.get(`${targets.apiBase}/api/sign-in-settings`, {
      headers,
      tags: { name: "GET /api/sign-in-settings" },
    });
    recordOutcome(response, "sign_in_settings", trends.apiSignInSettings, [200]);
  } else if (roll < 0.68) {
    const response = http.get(`${targets.apiBase}/api/ready`, {
      headers,
      tags: { name: "GET /api/ready" },
    });
    recordOutcome(response, "api_ready", trends.apiReady, [204]);
  } else if (roll < 0.78) {
    const response = http.get(`${targets.siteBase}/`, {
      headers,
      redirects: 2,
      tags: { name: "GET site/" },
    });
    recordOutcome(response, "site_home", trends.siteHome, [200]);
  } else if (roll < 0.85) {
    const response = http.get(`${targets.siteBase}/platform-specs`, {
      headers,
      redirects: 2,
      tags: { name: "GET site/platform-specs" },
    });
    recordOutcome(response, "site_specs", trends.siteSpecs, [200]);
  } else if (roll < 0.92) {
    hitBlog();
  } else if (roll < 0.97 || skipOpenApi) {
    hitDocs();
  } else {
    const response = http.get(`${targets.apiBase}/api/v1/openapi.json`, {
      headers,
      tags: { name: "GET /api/v1/openapi.json" },
    });
    recordOutcome(response, "api_openapi", trends.apiOpenApi, [200]);
  }
}

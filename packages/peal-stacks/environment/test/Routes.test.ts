import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { recordStack } from "peal-stacks-account/Recording";

import { environment } from "../src/Environment.ts";
import {
  adminRoutes,
  clientErrorsRoute,
  emailAssetsRoute,
  type IngressRule,
  ingressRules,
  publicCallbackRoutes,
  type Route,
  shortLinkPattern,
} from "../src/Routes.ts";
import { environmentSettings } from "../src/Settings.ts";

const { sandbox, production } = environmentSettings;

const audiences = {
  app: "app-aud",
  admin: "admin-aud",
  blog: "blog-aud",
  grafana: "grafana-aud",
  ssh: "ssh-aud",
};

/** A rule as one line: host name, path, service, and the audience cloudflared checks. */
const compact = (rule: IngressRule) => [
  rule.hostname,
  rule.path ?? "*",
  rule.service,
  rule.originRequest?.access.audTag.join(",") ?? "-",
];

/** A pattern as cloudflared reads it: `(?i)` at its start is a case-insensitive match. */
const regexOf = (pattern: string) =>
  pattern.startsWith("(?i)")
    ? new RegExp(pattern.slice(4), "iu")
    : new RegExp(pattern, "u");

const matches = (route: Route, path: string) =>
  regexOf(route.pattern).test(path);

describe("the sandbox's routes", () => {
  it("open what carries no credentials, and check the app's audience everywhere else", () => {
    assert.deepStrictEqual(ingressRules(sandbox, audiences).map(compact), [
      [
        "sandbox-grafana.peal.social",
        "*",
        "http://grafana:3000",
        "grafana-aud",
      ],
      // The SSH name is SSH's own tunnel's (`sshTunnel: serving`).
      [
        "sandbox.peal.social",
        "^/+api/+channels/+oauth/",
        "http://api:3000",
        "-",
      ],
      [
        "sandbox.peal.social",
        "^/+api/+auth/+stripe/+webhook/*$",
        "http://api:3000",
        "-",
      ],
      [
        "sandbox.peal.social",
        "^/+api/+stripe/+meter-errors/*$",
        "http://api:3000",
        "-",
      ],
      [
        "sandbox.peal.social",
        "^/+api/+data-deletion/+(facebook|instagram|threads)(/+deauthorize)?/*$",
        "http://api:3000",
        "-",
      ],
      [
        "sandbox.peal.social",
        "^/+api/+platform-events/+meta/+(facebook|instagram)/*$",
        "http://api:3000",
        "-",
      ],
      [
        "sandbox.peal.social",
        "^/+api/+client-errors/*$",
        "http://api:3000",
        "-",
      ],
      [
        "sandbox.peal.social",
        String.raw`^/+api/+email-assets/+[a-z0-9-]+\.(gif|png)$`,
        "http://api:3000",
        "-",
      ],
      [
        "sandbox.peal.social",
        String.raw`^/+(api/|\.well-known/oauth-)`,
        "http://api:3000",
        "app-aud",
      ],
      ["sandbox.peal.social", "*", "http://web:3001", "app-aud"],
      [
        "sandbox-site.peal.social",
        "(?i)^/+blog/+_emdash",
        "http_status:404",
        "-",
      ],
      [
        "sandbox-site.peal.social",
        "^/+_emdash/+api/+media/+file/",
        "http://blog:4324",
        "app-aud",
      ],
      [
        "sandbox-site.peal.social",
        "(?i)^/+_emdash(/|$)",
        "http://blog:4324",
        "app-aud",
      ],
      [
        "sandbox-site.peal.social",
        "^/+blog(/|$)",
        "http://blog:4324",
        "app-aud",
      ],
      ["sandbox-site.peal.social", "*", "http://site:8080", "app-aud"],
      ["sandbox-docs.peal.social", "*", "http://site:8081", "app-aud"],
      [
        "sandbox.peal.link",
        "^/api/l/[0-9A-Za-z]{7}$",
        "http://api:3000",
        "app-aud",
      ],
      ["sandbox.peal.link", "*", "http_status:404", "-"],
    ]);
  });
});

describe("production's routes", () => {
  it("guard the admin, the blog's admin, Grafana and SSH, and leave the rest public", () => {
    assert.deepStrictEqual(ingressRules(production, audiences).map(compact), [
      ["grafana.peal.social", "*", "http://127.0.0.1:13000", "grafana-aud"],
      ["ssh.peal.social", "*", "ssh://127.0.0.1:22", "ssh-aud"],
      [
        "app.peal.social",
        "(?i)^/+api/+auth/+admin(/|$)",
        "http://127.0.0.1:3000",
        "admin-aud",
      ],
      [
        "app.peal.social",
        "(?i)^/+api/+admin(/|$)",
        "http://127.0.0.1:3000",
        "admin-aud",
      ],
      [
        "app.peal.social",
        "(?i)^/+((en|fr)/+)?admin(/|$)",
        "http://127.0.0.1:3001",
        "admin-aud",
      ],
      [
        "app.peal.social",
        String.raw`^/+(api/|\.well-known/oauth-)`,
        "http://127.0.0.1:3000",
        "-",
      ],
      ["app.peal.social", "*", "http://127.0.0.1:3001", "-"],
      ["peal.social", "^/+pulse/+site/", "http://127.0.0.1:3001", "-"],
      ["docs.peal.social", "^/+pulse/+site/", "http://127.0.0.1:3001", "-"],
      ["peal.social", "(?i)^/+blog/+_emdash", "http_status:404", "-"],
      [
        "peal.social",
        "^/+_emdash/+api/+media/+file/",
        "http://127.0.0.1:4324",
        "-",
      ],
      [
        "peal.social",
        "(?i)^/+_emdash(/|$)",
        "http://127.0.0.1:4324",
        "blog-aud",
      ],
      ["peal.social", "^/+blog(/|$)", "http://127.0.0.1:4324", "-"],
      ["peal.social", "*", "http://127.0.0.1:4321", "-"],
      ["docs.peal.social", "*", "http://127.0.0.1:4323", "-"],
      ["peal.link", "^/api/l/[0-9A-Za-z]{7}$", "http://127.0.0.1:3000", "-"],
      ["peal.link", "*", "http_status:404", "-"],
    ]);
  });
});

describe("the routes Access treats apart", () => {
  it("open the addresses outside services call, and nothing beside them", () => {
    const open = [...publicCallbackRoutes, clientErrorsRoute, emailAssetsRoute];
    const isOpen = (path: string) => open.some((route) => matches(route, path));

    for (const path of [
      "/api/channels/oauth/bluesky/client-metadata.json",
      "/api/auth/stripe/webhook",
      "/api/stripe/meter-errors",
      "/api/data-deletion/facebook",
      "/api/data-deletion/instagram/deauthorize",
      "/api/platform-events/meta/instagram",
      "/api/client-errors",
      "/api/email-assets/logo-2x.png",
    ]) {
      assert.isTrue(isOpen(path), path);
    }
    for (const path of [
      "/api/channels",
      "/api/data-deletion/x",
      "/api/email-assets/index.html",
      "/api/email-assets/../admin.png",
      "/api/workspaces",
    ]) {
      assert.isFalse(isOpen(path), path);
    }
  });

  it("guard the admin's pages and APIs in any letter case and locale, and nothing beside", () => {
    const isAdmin = (path: string) =>
      adminRoutes.some((route) => matches(route, path));

    for (const path of [
      "/admin",
      "/en/admin/users",
      "/FR/Admin",
      "/api/admin/x",
      "/api/auth/admin",
    ]) {
      assert.isTrue(isAdmin(path), path);
    }
    for (const path of ["/administrator", "/de/admin", "/api/administer"]) {
      assert.isFalse(isAdmin(path), path);
    }
  });

  it("covers at the edge each path the tunnel opens or guards", () => {
    const routed = [
      "/api/channels/oauth/bluesky/client-metadata.json",
      "/api/data-deletion/threads/deauthorize",
      "/api/platform-events/meta/facebook",
      "/api/email-assets/logo.gif",
      "/fr/admin/users",
      "/api/auth/admin/list-users",
    ];
    for (const path of routed) {
      const routes = [
        ...publicCallbackRoutes,
        clientErrorsRoute,
        emailAssetsRoute,
        ...adminRoutes,
      ];
      const route = routes.find((candidate) => matches(candidate, path));
      const covered = route?.prefixes.some((prefix) =>
        path.toLowerCase().startsWith(`/${prefix}`)
      );

      assert.isTrue(covered, path);
    }
  });

  it("let a short link's code alone through to the server", () => {
    const shortLink = new RegExp(shortLinkPattern, "u");

    assert.isTrue(shortLink.test("/api/l/Ab3dE7x"));
    assert.isFalse(shortLink.test("/api/l/Ab3dE7"));
    assert.isFalse(shortLink.test("/api/l/Ab3dE7x/extra"));
  });
});

describe("the tunnel's routes at Cloudflare", () => {
  it.effect("are written only once the stage reads them remotely", () =>
    Effect.gen(function* () {
      const local = yield* recordStack(environment({ ...sandbox, tunnelIngress: "local" }, synthetic), {
        stack: "Environment",
        stage: "sandbox",
      });
      const remote = yield* recordStack(
        environment({ ...sandbox, tunnelIngress: "remote" }, synthetic),
        { stack: "Environment", stage: "sandbox" }
      );
      const routes = remote.recorded.find(
        (resource) => resource.id === "TunnelRoutes"
      );

      assert.isUndefined(
        local.recorded.find((resource) => resource.id === "TunnelRoutes")
      );
      assert.deepStrictEqual(routes?.props, {
        tunnelId: "Tunnel-id",
        ingress: ingressRules(sandbox, {
          app: "AccessApp-aud",
          grafana: "AccessGrafana-aud",
          ssh: "AccessSsh-aud",
        }),
        catchAllService: "http_status:404",
      });
    })
  );
});

describe("the sandbox's routes at the App stack", () => {
  it("reach the App stack's services by their aliases on its edge networks", () => {
    const rules = ingressRules(sandbox, { app: "app-aud", grafana: "grafana-aud", ssh: "ssh-aud" });
    const serviceOf = (hostname: string, path?: string) =>
      rules.find((rule) => rule.hostname === hostname && rule.path === path)?.service;
    assert.strictEqual(sandbox.tunnelIngress, "remote");
    assert.strictEqual(serviceOf("sandbox.peal.social", String.raw`^/+(api/|\.well-known/oauth-)`), "http://api:3000");
    assert.strictEqual(serviceOf("sandbox.peal.social"), "http://web:3001");
    assert.strictEqual(serviceOf("sandbox-site.peal.social"), "http://site:8080");
    assert.strictEqual(serviceOf("sandbox-docs.peal.social"), "http://site:8081");
    assert.strictEqual(serviceOf("sandbox-site.peal.social", "^/+blog(/|$)"), "http://blog:4324");
    assert.strictEqual(serviceOf("sandbox-grafana.peal.social"), "http://grafana:3000");
    // SSH rides its own tunnel, never the main one, whose connector the App stack deploys over it.
    assert.isUndefined(serviceOf("sandbox-ssh.peal.social"));
    // Were SSH's tunnel off, the name would answer 404 here: the edge has no way to the host's sshd.
    const without = ingressRules({ ...sandbox, sshTunnel: "none" }, { app: "app-aud", grafana: "grafana-aud", ssh: "ssh-aud" });
    assert.strictEqual(without.find((rule) => rule.hostname === "sandbox-ssh.peal.social")?.service, "http_status:404");
  });

  it("keep production's on the loopback, untouched", () => {
    assert.strictEqual(production.tunnelIngress, "local");
    assert.strictEqual(production.origins.server, "http://127.0.0.1:3000");
  });
});

const synthetic = {
  zoneId: "zone-synthetic",
  linkZoneId: "link-zone-synthetic",
  ownerPolicyId: "owner-policy",
  publicCallbacksPolicyId: "callbacks-policy",
};

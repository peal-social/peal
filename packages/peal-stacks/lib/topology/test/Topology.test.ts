import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  adminUser,
  domains,
  environments,
  findRepositoryRoot,
  hostOf,
  uptimeHosts,
} from "../src/index.ts";

describe("peal-stacks-topology", () => {
  it("resolves bare and subdomain labels cleanly", () => {
    expect(hostOf("peal.social", "@")).toBe("peal.social");
    expect(hostOf("peal.social", "docs")).toBe("docs.peal.social");
  });

  it("derives sandbox and production hosts and URLs consistently", () => {
    expect(environments.production.hosts).toStrictEqual({
      app: "app.peal.social",
      site: "peal.social",
      docs: "docs.peal.social",
      ssh: "ssh.peal.social",
      cli: "cli.peal.social",
      shortLinks: "peal.link",
    });
    expect(environments.sandbox.hosts).toStrictEqual({
      app: "sandbox.peal.social",
      site: "sandbox-site.peal.social",
      docs: "sandbox-docs.peal.social",
      ssh: "sandbox-ssh.peal.social",
      cli: undefined,
      shortLinks: "sandbox.peal.link",
    });
    expect(environments.production.urls.shortLinkBase).toBe("https://peal.link/");
    expect(environments.sandbox.urls.shortLinkBase).toBe("https://sandbox.peal.link/");
    expect(uptimeHosts.monitor).toBe(`uptime.${domains.main}`);
    expect(uptimeHosts.status).toBe(`status.${domains.main}`);
    expect(adminUser).toBe("ops");
  });

  it("finds the repository root cleanly", () => {
    const root = findRepositoryRoot();
    expect(root.endsWith("/")).toBe(true);
    expect(existsSync(join(root, "package.json"))).toBe(true);
    expect(existsSync(join(root, "packages", "peal-stacks", "AGENTS.md"))).toBe(true);
  });
});

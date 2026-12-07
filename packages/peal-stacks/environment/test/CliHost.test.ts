// The command line's install host (src/CliHost.ts): the Worker's module,
// loaded here as it is uploaded, answers each request it is meant to.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { cliDocs, cliReleaseDownloads, cliWorkerSource } from "../src/CliHost.ts";

interface WorkerModule {
  readonly default: { readonly fetch: (request: Request) => Response };
}

const isWorkerModule = (value: unknown): value is WorkerModule =>
  typeof value === "object" &&
  value !== null &&
  "default" in value &&
  typeof (value as { readonly default?: unknown }).default === "object" &&
  (value as { readonly default?: unknown }).default !== null &&
  typeof (value as { readonly default?: { readonly fetch?: unknown } }).default?.fetch ===
    "function";

const tempDir = mkdtempSync(join(tmpdir(), "peal-cli-host-"));
const workerFile = join(tempDir, "worker.mjs");
let loaded: unknown;
try {
  writeFileSync(workerFile, cliWorkerSource(cliReleaseDownloads, cliDocs), "utf8");
  loaded = await import(pathToFileURL(workerFile).href);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
if (!isWorkerModule(loaded)) {
  throw new Error("The Worker's module has no default export");
}
const worker = loaded.default;

const answer = (
  path: string,
  init: { readonly method?: string; readonly userAgent?: string } = {},
) =>
  worker.fetch(
    new Request(`https://cli.peal.social${path}`, {
      method: init.method ?? "GET",
      headers: init.userAgent === undefined ? {} : { "user-agent": init.userAgent },
    }),
  );

describe("the install host's Worker", () => {
  it.each(["install.sh", "install.ps1"])("redirects /%s to the latest release's copy", (script) => {
    const response = answer(`/${script}`);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      `https://github.com/peal-social/peal/releases/latest/download/${script}`,
    );
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
  });

  it.each([
    ["curl/8.7.1", "install.sh"],
    ["Wget/1.21.4", "install.sh"],
    [
      "Mozilla/5.0 (Windows NT 10.0; Microsoft Windows 10.0.26100; en-US) PowerShell/7.5.0",
      "install.ps1",
    ],
    [
      "Mozilla/5.0 (Windows NT; Windows NT 10.0; en-US) WindowsPowerShell/5.1.26100.1",
      "install.ps1",
    ],
  ])("redirects / from %s to %s", (userAgent, script) => {
    expect(answer("/", { userAgent }).headers.get("location")).toBe(
      `${cliReleaseDownloads}/${script}`,
    );
  });

  it("sends a browser at / to the install page", () => {
    const response = answer("/", {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://docs.peal.social/developers/cli");
  });

  it("answers HEAD as GET", () => {
    expect(answer("/install.sh", { method: "HEAD" }).status).toBe(302);
  });

  it.each(["/install", "/install.sh/x", "/peal-linux-x64", "/.env"])(
    "answers 404 to %s",
    (path) => {
      expect(answer(path).status).toBe(404);
    },
  );

  it("refuses any other method", () => {
    const response = answer("/install.sh", { method: "POST" });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
  });

  it("holds no script of its own, only the release's address", () => {
    const source = cliWorkerSource(cliReleaseDownloads, cliDocs);

    expect(source).not.toContain("#!/bin/sh");
    expect(source).not.toContain("raw.githubusercontent.com");
    expect(cliReleaseDownloads).toMatch(/\/releases\/latest\/download$/u);
  });
});

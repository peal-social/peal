import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { copyShared, sharedFolder, writeShared } from "../src/Docker/SharedFiles.ts";

// Production's cutover deploy ran under `umask 077`: the data sources'
// provisioning file it wrote for Grafana's image was 600, the image kept
// that mode, and Grafana, which runs as its own user, crash-looped on
// "permission denied" (2026-12-01). What a deploy writes for an image is
// readable by every user, whatever the operator's umask.

const folders: string[] = [];
let umask: number | undefined;
afterEach(() => {
  if (umask !== undefined) process.umask(umask);
  umask = undefined;
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const modeOf = (path: string) => statSync(path).mode & 0o777;

describe("a file a deploy writes for an image", () => {
  it("is readable by every user under the most private umask", () => {
    const root = mkdtempSync(join(tmpdir(), "peal-shared-files-"));
    folders.push(root);
    const source = join(root, "rules.yaml");
    writeFileSync(source, "synthetic: rules\n");
    umask = process.umask(0o077);

    const folder = sharedFolder(join(root, "grafana", "production", "datasources"));
    writeShared(join(folder, "datasources.yaml"), "apiVersion: 1\n");
    copyShared(source, join(folder, "rules.yaml"));

    expect(modeOf(join(root, "grafana"))).toBe(0o755);
    expect(modeOf(join(root, "grafana", "production"))).toBe(0o755);
    expect(modeOf(folder)).toBe(0o755);
    expect(modeOf(join(folder, "datasources.yaml"))).toBe(0o644);
    expect(modeOf(join(folder, "rules.yaml"))).toBe(0o644);
    expect(readFileSync(join(folder, "rules.yaml"), "utf8")).toBe("synthetic: rules\n");
  });

  it.each([
    "../peal-stacks/app/src/Grafana.ts",
    "../peal-stacks/app/src/GrafanaAlerting.ts",
    "../peal-stacks/app/src/Door.ts",
    "src/Docker/Runtime.ts",
  ])("is written through the shared files' helpers in %s", (file) => {
    const source = readFileSync(join(new URL("..", import.meta.url).pathname, file), "utf8");
    expect(source).not.toMatch(/\b(writeFileSync|copyFileSync|mkdirSync)\(/u);
    expect(source).toMatch(/\b(writeShared|copyShared|sharedFolder)\(/u);
  });

  it("is written by a deploy whose process makes every file readable, Alchemy's bundles included", () => {
    const root = new URL("../../peal-stacks/app/", import.meta.url).pathname;
    expect(readFileSync(join(root, "alchemy.run.ts"), "utf8")).toMatch(/process\.umask\(0o022\)/u);
    for (const script of ["scripts/stage.sh", "scripts/production.sh"]) {
      expect(readFileSync(join(root, script), "utf8")).toMatch(/^umask 022$/mu);
    }
  });
});

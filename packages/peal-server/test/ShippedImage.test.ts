import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { loadScript } from "../src/Docker/ShippedImage.ts";

// An image a server's stage runs is built on the deploying machine and
// sent to the server's engine: the 4 GB sandbox could not build the web
// app's and the site's beside its running stack. The script that sends it
// runs here against a stand-in `docker`, which logs what it is asked and
// answers the server's image id from a file.

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const run = (onServer: string | undefined) => {
  const folder = mkdtempSync(join(tmpdir(), "peal-shipped-image-"));
  folders.push(folder);
  const log = join(folder, "calls");
  const docker = join(folder, "docker");
  writeFileSync(
    docker,
    [
      "#!/bin/bash",
      `echo "$*" >> ${JSON.stringify(log)}`,
      'if [ "$3" = image ] && [ "$4" = inspect ]; then',
      onServer === undefined ? "  exit 1" : `  echo ${JSON.stringify(onServer)}; exit 0`,
      "fi",
      'if [ "$1" = save ]; then echo synthetic-archive; fi',
      'if [ "$3" = load ]; then cat > /dev/null; fi',
      "",
    ].join("\n"),
  );
  chmodSync(docker, 0o755);
  execFileSync("/bin/bash", ["-c", loadScript], {
    env: {
      PATH: `${folder}:/usr/bin:/bin`,
      IMAGE: "app-webimage-sandbox:0123456789abcdef",
      IMAGE_ID: "sha256:synthetic-built-here",
      TARGET: "peal-sandbox",
    },
  });
  return readFileSync(log, "utf8").trim().split("\n");
};

describe("an image built here for a server's engine", () => {
  it("is saved here and loaded into the server's engine when the server has not that build", () => {
    const calls = run(undefined);
    expect(calls).toContain("save app-webimage-sandbox:0123456789abcdef");
    expect(calls).toContain("--context peal-sandbox load");
  });

  it("is loaded again when the server holds another build under its name", () => {
    expect(run("sha256:synthetic-older-build")).toContain("--context peal-sandbox load");
  });

  it("is not sent again when the server holds that very build", () => {
    const calls = run("sha256:synthetic-built-here");
    expect(calls.filter((call) => call.startsWith("save") || call.endsWith("load"))).toEqual([]);
  });
});

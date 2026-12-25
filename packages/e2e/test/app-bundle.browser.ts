import { expect, it } from "bun:test";
import path from "node:path";

const assets = path.resolve(import.meta.dirname, "../../app/dist/assets");

it("leaves the public REST contract out of the web app", async () => {
  const names = await Array.fromAsync(new Bun.Glob("*.js").scan(assets));
  expect(names).not.toBeEmpty();

  const chunks = await Promise.all(
    names.map(async (name) => await Bun.file(path.join(assets, name)).text())
  );

  const bundle = chunks.join("\n");
  expect(bundle).toContain("WorkspacePosts");
  expect(bundle.includes("/profiles/by-external/")).toBeFalse();
});

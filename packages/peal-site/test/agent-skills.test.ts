// The agent skills this site serves for discovery are the repository's
// own, byte for byte, and their index says so: each one's description, as
// its frontmatter gives it, and the SHA-256 of the file as it is served.
// The served files are committed under public/: after changing a skill,
// write them again with
// bun packages/peal-site/src/write-agent-skills.ts
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  indexText,
  linkedFiles,
  servedSkills,
  skillsIndex,
} from "../src/agent-skills.ts";

const skillsFolder = path.join(import.meta.dirname, "../../peal-skills/skills");

const served = path.join(
  import.meta.dirname,
  "../public/.well-known/agent-skills"
);

const source = (name: string) =>
  readFileSync(path.join(skillsFolder, name, "SKILL.md"));

const servedDocument = (name: string) =>
  readFileSync(path.join(served, name, "SKILL.md"));

const skills = servedSkills.map((name) => ({
  document: servedDocument(name),
  name,
}));

const index = skillsIndex(skills);

describe("the agent skills the site serves", () => {
  it("serves each of the repository's skills as it is", () => {
    for (const name of servedSkills) {
      expect(servedDocument(name).equals(source(name))).toBe(true);
    }
  });

  it("serves the files a skill's document links to, where its links lead", () => {
    for (const name of servedSkills) {
      const linked = linkedFiles(source(name).toString("utf-8"));

      expect(linked).toContain("references/http.md");

      for (const file of linked) {
        expect(
          readFileSync(path.join(served, name, file)).equals(
            readFileSync(path.join(skillsFolder, name, file))
          )
        ).toBe(true);
      }
    }
  });

  it("serves the index of what it serves", () => {
    expect(readFileSync(path.join(served, "index.json"), "utf-8")).toBe(
      indexText(skills)
    );
  });
  it("gives the digest of the bytes it serves", () => {
    const [entry] = index.skills;

    expect(entry?.digest).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(entry?.digest).toBe(
      `sha256:${createHash("sha256").update(servedDocument("peal")).digest("hex")}`
    );
  });
});

import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { Glob } from "bun";

import { REPO_ROOT } from "../src/lib/repo.ts";

const runbook = readFileSync(
  path.join(REPO_ROOT, "packages/stacks/runbooks/restore-database.md"),
  "utf-8"
);

const domainCommands = [
  ...new Glob("packages/domain/src/**/*.ts").scanSync({ cwd: REPO_ROOT }),
].flatMap((file) =>
  Array.from(
    readFileSync(path.join(REPO_ROOT, file), "utf-8").matchAll(
      /Domain\.Command\("(?<name>\w+)"/gu
    ),
    (match) => match.groups?.["name"] ?? ""
  )
);

/** Commands that take access away from someone, by the words the domain uses for it. */
const withdrawsAccess =
  /^(?:Revoke\w+|Disconnect\w+|EraseWorkspace|RemoveMember|ChangeMemberRole|ConfigureAdAccountWrites)$/u;

/** Commands after which a scheduled post goes out changed, at another time, or never. */
const changesPlannedPost = /^(?:Cancel|Schedule|Update)Post$/u;

const section = (start: string, end: string): string => {
  const from = runbook.indexOf(start);
  const to = runbook.indexOf(end, from);

  if (from === -1 || to === -1) {
    throw new Error(`The runbook has no section from "${start}" to "${end}"`);
  }

  return runbook.slice(from, to);
};

describe("database restore runbook", () => {
  it("lists every command that withdraws access", () => {
    const withdrawals = domainCommands.filter((name) =>
      withdrawsAccess.test(name)
    );

    expect(withdrawals).toContain("RevokeReviewBatch");
    expect(
      withdrawals.filter((name) => !runbook.includes(`"${name}"`))
    ).toStrictEqual([]);
  });

  it("lists every command that keeps a scheduled post from going out as planned", () => {
    const changes = domainCommands.filter((name) =>
      changesPlannedPost.test(name)
    );

    expect(changes.toSorted()).toStrictEqual([
      "CancelPost",
      "SchedulePost",
      "UpdatePost",
    ]);

    for (const name of changes) {
      expect(section("## 6. ", "## 7. ")).toContain(`"${name}"`);
      expect(section("## 9. ", "## 10. ")).toContain(`\`${name}\``);
    }
  });

  it("releases only the posts that wait in both databases, after holding them all", () => {
    const hold = runbook.indexOf("psql_peal peal < posts.sql");
    const compare = runbook.indexOf("psql_peal peal_damaged < posts.sql");

    const run = (files: Record<string, string>) => {
      const commands = [hold, compare].map((start) =>
        runbook.slice(start, runbook.indexOf("\n```", start))
      );

      const dir = mkdtempSync(path.join(os.tmpdir(), "peal-runbook-"));

      try {
        for (const [name, content] of Object.entries(files)) {
          writeFileSync(path.join(dir, name), content);
        }

        return Bun.spawnSync(
          [
            "bash",
            "-c",
            `psql_peal() { cat "$1-$(cat)" 2>/dev/null; }\n${commands.join("\n")}`,
          ],
          { cwd: dir }
        ).stdout.toString();
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    };

    const files = {
      "hold.sql": "hold",
      "peal-hold": "held\n",
      "peal-posts": "release a; -- 1\nrelease b; -- 2\nrelease c; -- 3\n",
      "peal-release a; -- 1": "released a\n",
      "posts.sql": "posts",
    };

    expect(
      run({
        ...files,
        "peal_damaged-posts": "release a; -- 1\nrelease b; -- 9\n",
      })
    ).toBe("held\nreleased a\n");
    expect(run({ ...files, "peal_damaged-posts": "" })).toBe("held\n");
    expect(run(files)).toBe("held\n");
  });

  it("withdraws restored access before the server starts", () => {
    const start = runbook.indexOf(
      "docker --context peal-prod-host start peal-prod-server"
    );

    const beforeStart = runbook.slice(0, start);

    expect(start).toBeGreaterThan(0);

    for (const statement of [
      'DELETE FROM "session"',
      'DELETE FROM "oauthRefreshToken"',
      'DELETE FROM "oauthConsent"',
      "UPDATE peal_visitor_tokens SET revoked = true",
      "UPDATE peal_api_keys SET revoked = true WHERE id = %L",
      "psql_peal peal_damaged < access.sql",
      "cat withdraw.txt roles.txt | psql_peal peal",
      "DELETE FROM peal_workspace_memberships",
      "UPDATE peal_workspace_memberships SET role",
      "DELETE FROM peal_oauth_tokens",
    ]) {
      expect(beforeStart).toContain(statement);
    }
  });

  it("prints only what differs between the two databases", () => {
    const start = runbook.indexOf("psql_peal peal < access.sql");
    const commands = runbook.slice(start, runbook.indexOf("\n```", start));
    const dir = mkdtempSync(path.join(os.tmpdir(), "peal-runbook-"));

    const files = {
      "access.sql": "access",
      "peal-access": "key kept\nkey revoked\nmember lost\n",
      "peal-roles": "owner a\neditor b\n",
      "peal_damaged-access": "key kept\n",
      "peal_damaged-roles": "owner a\nviewer b\n",
      "roles.sql": "roles",
    };

    try {
      for (const [name, content] of Object.entries(files)) {
        writeFileSync(path.join(dir, name), content);
      }

      const run = Bun.spawnSync(
        ["bash", "-c", `psql_peal() { cat "$1-$(cat)"; }\n${commands}`],
        { cwd: dir }
      );

      expect(run.exitCode).toBe(0);
      expect(readFileSync(path.join(dir, "withdraw.txt"), "utf-8")).toBe(
        "key revoked\nmember lost\n"
      );
      expect(readFileSync(path.join(dir, "roles.txt"), "utf-8")).toBe(
        "viewer b\n"
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("takes out what the damage did before anything is applied", () => {
    const apply = runbook.indexOf("cat withdraw.txt roles.txt | psql_peal");
    const review = runbook.indexOf("### Take out what the damage did");

    expect(review).toBeGreaterThan(runbook.indexOf("> withdraw.txt"));
    expect(review).toBeLessThan(apply);
    expect(runbook.slice(review, apply)).toContain("FROM peal_audit_events");
    expect(runbook.slice(review, apply)).toContain("| Delete the line");
  });

  it("repeats a withdrawal only when it was not the damage", () => {
    const list = section("## 6. ", "## 7. ");
    const comparison = section("### Take out what the damage did", "### If ");

    const fallback = section(
      "### If `peal_damaged` cannot be compared",
      "## 8. "
    );

    const repeat = section("## 9. ", "## 10. ");

    expect(list).toContain("**Cross out every command that was the damage");
    expect(list).toContain("above all for `EraseWorkspace`");
    expect(comparison).toContain("cross its command out in the step 6 list");
    expect(fallback).toContain(
      "apply the commands of step 6 that are not crossed out"
    );
    expect(repeat).toContain("every command of step 6 that is not crossed out");
    expect(repeat).toContain("**Never repeat a crossed-out command.**");
  });

  it("ends every API key when the damaged database cannot be read", () => {
    const fallback = runbook.slice(
      runbook.indexOf("### If `peal_damaged` cannot be compared"),
      runbook.indexOf("## 8. Start Peal")
    );

    expect(fallback).toContain("UPDATE peal_api_keys SET revoked = true;");
  });
});

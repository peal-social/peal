import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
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

  it("withdraws restored access before the server starts", () => {
    const start = runbook.indexOf(
      "docker --context peal-prod-host start peal-prod-server"
    );

    const beforeStart = runbook.slice(0, start);

    expect(start).toBeGreaterThan(0);

    for (const statement of [
      'DELETE FROM "session"',
      'DELETE FROM "oauthRefreshToken"',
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

  it("ends every API key when the damaged database cannot be read", () => {
    const fallback = runbook.slice(
      runbook.indexOf("### If `peal_damaged` cannot be read"),
      runbook.indexOf("## 8. Start Peal")
    );

    expect(fallback).toContain("UPDATE peal_api_keys SET revoked = true;");
  });
});

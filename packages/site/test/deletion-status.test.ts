import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import type { DeletionStatusFetch } from "../src/lib/deletion-status.ts";
import {
  DEFAULT_DELETION_STATUS_API_BASE,
  STAGING_DELETION_STATUS_API_BASE,
  describeDeletionStatus,
  fetchDeletionStatus,
  formatUtcTimestamp,
  resolveDeletionStatusApiBase,
} from "../src/lib/deletion-status.ts";

const siteRoot = path.resolve(import.meta.dirname, "..");

const fakeFetch =
  (
    handler: (url: string, init?: RequestInit) => Promise<Response> | Response
  ): DeletionStatusFetch =>
  async (url, init) =>
    await handler(url, init);

describe("Meta & Threads data deletion status lookup", () => {
  it("resolves production, staging, and custom API bases", () => {
    expect(resolveDeletionStatusApiBase(undefined, "peal.social")).toBe(
      DEFAULT_DELETION_STATUS_API_BASE
    );
    expect(
      resolveDeletionStatusApiBase("https://api.peal.social/", "peal.social")
    ).toBe("https://api.peal.social");
    expect(
      resolveDeletionStatusApiBase(
        "https://api.peal.social",
        "staging.peal.social"
      )
    ).toBe(STAGING_DELETION_STATUS_API_BASE);
    expect(
      resolveDeletionStatusApiBase(
        "https://social.example.com///",
        "social.example.com"
      )
    ).toBe("https://social.example.com");
  });

  it("formats ISO-8601 timestamps into deterministic UTC strings", () => {
    expect(formatUtcTimestamp("2026-12-25T21:05:00.000Z")).toBe(
      "2026-12-25 21:05 UTC"
    );
    expect(formatUtcTimestamp("not-a-timestamp")).toBeNull();
  });

  it("renders verified completed status with timestamps and account counts", async () => {
    let requestedUrl = "";

    const result = await fetchDeletionStatus({
      apiBase: "https://api.peal.social",
      code: "delfb0123456789abcdef012345",
      fetchImpl: fakeFetch((url) => {
        requestedUrl = url;

        return Response.json(
          {
            accounts_disconnected: 2,
            completed_at: "2026-12-25T22:00:00.000Z",
            confirmation_code: "delfb0123456789abcdef012345",
            ok: true,
            provider: "facebook",
            received_at: "2026-12-25T21:10:00.000Z",
            status: "completed",
            url: "https://peal.social/legal/data-deletion?code=delfb0123456789abcdef012345",
          },
          { status: 200 }
        );
      }),
    });

    expect(requestedUrl).toBe(
      "https://api.peal.social/api/data-deletion/status?code=delfb0123456789abcdef012345"
    );
    expect(result.kind).toBe("completed");

    const copy = describeDeletionStatus(result);

    expect(copy.heading).toBe("Deletion complete");
    expect(copy.timestamps).toBe(
      "Received 2026-12-25 21:10 UTC. Completed 2026-12-25 22:00 UTC."
    );
    expect(copy.body).toContain("2 Meta accounts");
    expect(copy.body).toContain("purged synced organic post analytics");
    expect(copy.followUp).toContain("privacy@peal.social");
  });

  it("renders completed status clearly when zero accounts were active", async () => {
    const result = await fetchDeletionStatus({
      apiBase: "https://api.peal.social",
      code: "delth0123456789abcdef012345",
      fetchImpl: fakeFetch(() =>
        Response.json(
          {
            accounts_disconnected: 0,
            completed_at: "2026-12-25T21:15:00.000Z",
            confirmation_code: "delth0123456789abcdef012345",
            ok: true,
            provider: "threads",
            received_at: "2026-12-25T21:15:00.000Z",
            status: "completed",
          },
          { status: 200 }
        )
      ),
    });

    expect(result.kind).toBe("completed");

    const copy = describeDeletionStatus(result);

    expect(copy.heading).toBe("Deletion complete");
    expect(copy.timestamps).toBe(
      "Received and completed 2026-12-25 21:15 UTC."
    );
    expect(copy.body).toContain("No connected Threads accounts");
  });

  it("renders pending_purge status clearly when zero accounts were active", () => {
    const copy = describeDeletionStatus({
      accountsDisconnected: 0,
      confirmationCode: "delth0123456789abcdef012345",
      kind: "pending_purge",
      provider: "threads",
      receivedAt: "2026-12-25T21:15:00.000Z",
    });

    expect(copy.heading).toBe("Deletion in progress");
    expect(copy.timestamps).toBe("Received 2026-12-25 21:15 UTC.");
    expect(copy.body).toContain("No active Threads accounts");
    expect(copy.body).toContain("within one hour");
  });

  it("renders pending_purge status with one-hour analytics purge explanation", async () => {
    const result = await fetchDeletionStatus({
      apiBase: "https://api.peal.social",
      code: "delfb9999999999999999999999",
      fetchImpl: fakeFetch(() =>
        Response.json(
          {
            accounts_disconnected: 1,
            completed_at: null,
            confirmation_code: "delfb9999999999999999999999",
            ok: true,
            provider: "facebook",
            received_at: "2026-12-25T21:30:00.000Z",
            status: "pending_purge",
          },
          { status: 200 }
        )
      ),
    });

    expect(result.kind).toBe("pending_purge");

    const copy = describeDeletionStatus(result);

    expect(copy.heading).toBe("Deletion in progress");
    expect(copy.timestamps).toBe("Received 2026-12-25 21:30 UTC.");
    expect(copy.body).toContain("1 Meta account");
    expect(copy.body).toContain("deleted the stored OAuth credentials");
    expect(copy.body).toContain("within one hour");
    expect(copy.followUp).toContain("Refresh this page later");
  });

  it("renders not_found on HTTP 404 and never falsely claims receipt", async () => {
    const result = await fetchDeletionStatus({
      apiBase: "https://api.peal.social",
      code: "arbitrary_fake_code",
      fetchImpl: fakeFetch(() =>
        Response.json(
          {
            confirmation_code: "arbitrary_fake_code",
            ok: false,
            status: "not_found",
          },
          { status: 404 }
        )
      ),
    });

    expect(result.kind).toBe("not_found");

    const copy = describeDeletionStatus(result);

    expect(copy.heading).toBe("Confirmation code not found");
    expect(copy.timestamps).toBeNull();
    expect(copy.body).toContain("No Meta or Threads data deletion request");
    expect(copy.body).not.toContain("was received");
  });

  it("falls back cleanly on network failure or 5xx without falsely claiming receipt", async () => {
    const networkResult = await fetchDeletionStatus({
      apiBase: "https://api.peal.social",
      code: "delfb_network_down",
      fetchImpl: fakeFetch(() => {
        throw new Error("network down");
      }),
    });

    expect(networkResult.kind).toBe("error");

    const copy = describeDeletionStatus(networkResult);

    expect(copy.heading).toBe("Status check unavailable");
    expect(copy.body).toContain("could not verify this confirmation code");
    expect(copy.body).not.toContain("was received");

    const serverErrorResult = await fetchDeletionStatus({
      apiBase: "https://api.peal.social",
      code: "delfb_server_503",
      fetchImpl: fakeFetch(
        () => new Response("Service Unavailable", { status: 503 })
      ),
    });

    expect(serverErrorResult.kind).toBe("error");
  });

  it("builds data-deletion.astro with dynamic status lookup markup and no static false-receipt claim", () => {
    if (
      !existsSync(path.join(siteRoot, "dist/legal/data-deletion/index.html"))
    ) {
      return;
    }

    const html = readFileSync(
      path.join(siteRoot, "dist/legal/data-deletion/index.html"),
      "utf-8"
    );

    expect(html).toContain('data-api-base="https://api.peal.social"');
    expect(html).toContain("data-deletion-heading");
    expect(html).toContain("data-deletion-timestamps");
    expect(html).toContain("data-deletion-body");
    expect(html).toContain("data-deletion-followup");
    expect(html).not.toContain("your deletion request was received");
  });
});

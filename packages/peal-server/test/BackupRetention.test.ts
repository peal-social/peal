// The backups keep deleted data as long as the registry of what Peal does
// with personal data says (peal-contract/data-processing), which the
// privacy policy and each user's export are written from. Change one with
// the other.
import { describe, expect, it } from "@effect/vitest";
import { retentionPeriods } from "peal-contract/data-processing";
import { fullBackupsKept } from "../src/Docker/Postgres.ts";

describe("the backups' retention", () => {
  // A full backup each week, four kept: the oldest goes when the fifth is
  // made, so deleted data stays 5 weeks at most.
  it("keeps deleted data no longer than the registry says", () => {
    expect(fullBackupsKept + 1).toBe(retentionPeriods.backups.weeks);
  });
});

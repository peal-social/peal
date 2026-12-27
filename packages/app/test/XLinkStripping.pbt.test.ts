import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { describe, expect, it } from "@effect/vitest";
import { hasXLink, xLinksIn } from "@peal/shared/PostText";
import {
  mergeEnterpriseStateIntoWorkspace,
  stripXLinksForCloud,
  stripXLinksFromText,
} from "../src/app/AppHelpers.ts";
import { makeInitialWorkspaceSnapshot } from "../src/state/WorkspaceData.ts";

const adversarialFragmentGen = gen.constantFrom(
  "Ship ",
  "peal",
  "https://peal.social/changelog",
  "http://example.com/a?b=1",
  "peal.social",
  ".social",
  ".com",
  ".io",
  "a",
  "https://x.co",
  " 🚀 ",
  " ",
  "(",
  ")",
  ",",
);

const adversarialTextGen = gen
  .array(adversarialFragmentGen, { maxLength: 10, minLength: 0 })
  .map((parts) => parts.join(""));

describe("X link stripping & enterprise state merge invariants (@anomaly/tear)", () => {
  propTest(
    "stripXLinksFromText always converges to zero X links even on adjacent/nested domain fragments (BUG-038)",
    property(adversarialTextGen, (text) => {
      const cleaned = stripXLinksFromText(text);
      expect(xLinksIn(cleaned)).toEqual([]);
      expect(hasXLink(cleaned)).toBe(false);
    }),
  );

  propTest(
    "stripXLinksForCloud removes every X link from both main copy and self-reply",
    property(
      gen.record({
        reply: adversarialTextGen,
        text: adversarialTextGen,
      }),
      ({ reply, text }) => {
        const result = stripXLinksForCloud({
          dayOfWeek: "Tue",
          editingPostId: null,
          firstComment: "",
          instagramFormat: "feed",
          mediaIds: [],
          platforms: ["x"],
          scheduledAtLabel: "Tomorrow",
          text,
          threadFollowUp: reply,
          tiktokMode: "directPost",
          title: "Draft",
          xLinkCapConfirmed: false,
          xOverrideText: "",
        });

        expect(hasXLink(result.cleanedText)).toBe(false);
        expect(hasXLink(result.replyText)).toBe(false);
      },
    ),
  );

  it("clears seeded developerLogs when live workspace state is authoritative and empty (BUG-038)", () => {
    const workspace = makeInitialWorkspaceSnapshot().workspaces[0];
    expect(workspace).toBeDefined();
    if (workspace === undefined) {
      return;
    }

    const merged = mergeEnterpriseStateIntoWorkspace(
      workspace,
      {
        auditLogs: [],
        developerLogs: [],
        oauthApps: [],
        saml: {
          acsUrl: "",
          domain: "",
          domainVerified: false,
          enabled: false,
          entityId: "",
          metadataUrl: "",
        },
        scim: {
          connectionId: "",
          enabled: false,
          endpointUrl: "",
          lastSyncedAt: "",
          syncedMembersCount: 0,
          tokenPrefix: "",
        },
      },
      { authoritative: true },
    );

    expect(merged.developerLogs).toEqual([]);
    expect(merged.auditLogs).toEqual([]);
    expect(merged.oauthApps).toEqual([]);
  });
});

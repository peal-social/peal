import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { account } from "../src/Account.ts";
import { type Recorded, recordStack } from "../src/Recording.ts";
import {
  type AccountSecrets,
  type AccountSettings,
  accountSettings,
  readAccountSecrets,
} from "../src/Settings.ts";
import { accountStage } from "../src/Stack.ts";

/** Synthetic secrets: documentation addresses, and a mailbox of no one. */
const secrets: AccountSecrets = {
  ownerEmail: "owner@example.test",
  uptimeIpv4: "192.0.2.10",
  uptimeIpv6: "2001:db8::10",
};

const record = (settings: AccountSettings = accountSettings, withSecrets = secrets) =>
  recordStack(account(settings, withSecrets), {
    stack: "Account",
    stage: accountStage,
  });

const byId = (recorded: ReadonlyArray<Recorded>, id: string) =>
  recorded.find((resource) => resource.id === id);

const withConfig = (env: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env));

describe("the Account stack", () => {
  it.effect("protects what holds data or routes traffic, as Pulumi did", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      const protectedIds = recorded
        .filter((resource) => resource.removalPolicy === "protect")
        .map((resource) => resource.id)
        .toSorted();

      assert.deepStrictEqual(protectedIds, [
        "BlogRedirectHost",
        "LinkDnssec",
        "LinkRedirect",
        "LinkRewrite",
        "LinkUrlNormalization",
        "LinkZone",
        "MailDkim",
        "MailMx",
        "MailSpf",
        "OneTimePin",
        "OwnerOnly",
        "PublicCallbacks",
        "SiteCache",
        "SiteRedirect",
        "StatusCname",
        "UptimeA",
        "UptimeAaaa",
        "UrlNormalization",
      ]);
    }),
  );

  it.effect("lets the owner's address alone through the owner's policy", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();

      assert.deepStrictEqual(byId(recorded, "OwnerOnly")?.props, {
        name: `${accountSettings.ownerName} only`,
        decision: "allow",
        include: [{ email: { email: "owner@example.test" } }],
      });
    }),
  );

  it.effect("makes no AAAA record for an uptime server without IPv6", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record(accountSettings, {
        ...secrets,
        uptimeIpv6: undefined,
      });

      assert.isUndefined(byId(recorded, "UptimeAaaa"));
      assert.isDefined(byId(recorded, "UptimeA"));
    }),
  );

  it.effect("makes no _atproto record without a Bluesky DID", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record({
        ...accountSettings,
        blueskyDid: undefined,
      });

      assert.isUndefined(byId(recorded, "BlueskyHandle"));
    }),
  );

  it.effect("names each domain verification record after who asked", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record({
        ...accountSettings,
        domainVerifications: { example: "example-site-verification=synthetic" },
      });
      const verifications = recorded.filter((resource) =>
        resource.id.startsWith("DomainVerification-"),
      );

      assert.deepStrictEqual(
        verifications.map((resource) => [resource.id, resource.props]),
        [
          [
            "DomainVerification-example",
            {
              ttl: 1,
              comment: "",
              zoneId: "lookup-Zone-peal.social-zone-id",
              name: "peal.social",
              type: "TXT",
              content: '"example-site-verification=synthetic"',
              proxied: false,
            },
          ],
        ],
      );
    }),
  );

  it.effect("creates the broadcast Resend domain and publishes its DNS records and DMARC", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();

      assert.deepStrictEqual(byId(recorded, "BroadcastDomain")?.props, {
        name: "updates.peal.social",
        region: "eu-west-1",
      });
      assert.deepStrictEqual(byId(recorded, "BroadcastMailDkim")?.props, {
        ttl: 1,
        comment: "",
        zoneId: "lookup-Zone-peal.social-zone-id",
        name: "resend._domainkey.updates.peal.social",
        type: "TXT",
        content: '"p=synthetic-BroadcastDomain"',
      });
      assert.deepStrictEqual(byId(recorded, "BroadcastMailSpfMx")?.props, {
        ttl: 1,
        comment: "",
        zoneId: "lookup-Zone-peal.social-zone-id",
        name: "send.updates.peal.social",
        type: "MX",
        content: "feedback-smtp.eu-west-1.amazonses.com",
        priority: 10,
      });
      assert.deepStrictEqual(byId(recorded, "BroadcastMailSpfTxt")?.props, {
        ttl: 1,
        comment: "",
        zoneId: "lookup-Zone-peal.social-zone-id",
        name: "send.updates.peal.social",
        type: "TXT",
        content: '"v=spf1 include:amazonses.com ~all"',
      });
      assert.deepStrictEqual(byId(recorded, "BroadcastMailSpfRsend")?.props, {
        ttl: 1,
        comment: "",
        zoneId: "lookup-Zone-peal.social-zone-id",
        name: "rsend.updates.peal.social",
        type: "CNAME",
        content: "send.forge.rmta.net",
      });
      assert.deepStrictEqual(byId(recorded, "BroadcastMailDmarc")?.props, {
        ttl: 1,
        comment: "",
        zoneId: "lookup-Zone-peal.social-zone-id",
        name: "_dmarc.updates.peal.social",
        type: "TXT",
        content: '"v=DMARC1; p=none;"',
      });
    }),
  );
});

describe("the Account stack's settings", () => {
  it("writes each verification text so it cannot break out of its record's quotes", () => {
    for (const text of Object.values(accountSettings.domainVerifications)) {
      assert.match(text, /^[\w.-]+=[\w.=-]+$/u);
    }
  });

  it("takes the uptime server's names as first-level labels", () => {
    for (const label of Object.values(accountSettings.uptime)) {
      assert.match(label, /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/u);
    }
  });
});

describe("the Account stack's secrets", () => {
  const env = {
    PEAL_OWNER_EMAIL: "owner@example.test",
    PEAL_UPTIME_IPV4: "192.0.2.10",
  };

  it.effect("reads the owner's address and the uptime server's, IPv6 optional", () =>
    Effect.gen(function* () {
      const read = yield* readAccountSecrets.pipe(withConfig(env));

      assert.deepStrictEqual(read, {
        ownerEmail: "owner@example.test",
        uptimeIpv4: "192.0.2.10",
        uptimeIpv6: undefined,
      });
    }),
  );

  it.effect("refuses an address of the wrong family", () =>
    Effect.gen(function* () {
      const wrongFamily = yield* readAccountSecrets.pipe(
        withConfig({ ...env, PEAL_UPTIME_IPV4: "2001:db8::10" }),
        Effect.exit,
      );
      const wrongSix = yield* readAccountSecrets.pipe(
        withConfig({ ...env, PEAL_UPTIME_IPV6: "192.0.2.10" }),
        Effect.exit,
      );

      assert.isTrue(Exit.isFailure(wrongFamily));
      assert.isTrue(Exit.isFailure(wrongSix));
    }),
  );

  it.effect("refuses to run without the owner's address", () =>
    Effect.gen(function* () {
      const exit = yield* readAccountSecrets.pipe(
        withConfig({ PEAL_UPTIME_IPV4: "192.0.2.10" }),
        Effect.exit,
      );

      assert.isTrue(Exit.isFailure(exit));
    }),
  );
});

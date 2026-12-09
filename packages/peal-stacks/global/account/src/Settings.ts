import { isIPv4, isIPv6 } from "node:net";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { domains, uptimeHosts } from "peal-stacks-topology";

/**
 * What the Account stack makes, all of it public: the domain, the
 * short-link domain, the names of the records and of the owner's policy.
 * The secrets (the owner's address, the uptime server's addresses) are
 * {@link AccountSecrets}, read with `Config`; the account id comes from the
 * Alchemy profile that deploys, never from here.
 */
export interface AccountSettings {
  /** The zone Peal's host names live in (peal.social). */
  readonly domain: string;
  /** The short links' own zone (peal.link). */
  readonly linkDomain: string;
  /** The owner's first name, in the name of the policy that lets them in. */
  readonly ownerName: string;
  /**
   * The uptime server's name and its status page's, first-level labels of
   * the domain.
   */
  readonly uptime: {
    readonly hostname: string;
    readonly statusHostname: string;
  };
  /**
   * The DID of Peal's Bluesky account, whose handle is the domain itself:
   * the `_atproto` record. Unset, none is made.
   */
  readonly blueskyDid: string | undefined;
  /**
   * What outside services read on the bare domain to check that Peal owns
   * it, by who asked: one TXT record each.
   */
  readonly domainVerifications: Readonly<Record<string, string>>;
  /**
   * Google Workspace DKIM public key, published at `<selector>._domainkey.<domain>`.
   * Unset, no DKIM record is made.
   */
  readonly googleDkim:
    | {
        readonly selector: string;
        readonly value: string;
      }
    | undefined;
  /**
   * Dedicated subdomain for marketing and changelog broadcasts (e.g.
   * `updates` → `updates.peal.social`), isolating broadcast sender reputation
   * from transactional mail on the root domain. Managed as a `Resend.Domain`
   * whose DKIM and Return-Path DNS records are published automatically beside
   * DMARC in Cloudflare DNS.
   */
  readonly broadcastMail:
    | {
        readonly subdomain: string;
        readonly region: "us-east-1" | "eu-west-1" | "sa-east-1" | "ap-northeast-1";
        readonly dmarc: string;
      }
    | undefined;
  /**
   * How long Cloudflare's edge keeps a resized image of the blog, in
   * seconds: a day. EmDash overwrites a replaced image under the same key,
   * with no hash in its URLs (packages/peal-blog, "Purging an image").
   */
  readonly blogImageEdgeTtl: number;
}

/**
 * The account's settings. Everything here was already public in the Pulumi
 * stack's file; nothing secret belongs here.
 */
export const accountSettings: AccountSettings = {
  domain: domains.main,
  linkDomain: domains.link,
  ownerName: "Maxime",
  uptime: { hostname: uptimeHosts.monitorLabel, statusHostname: uptimeHosts.statusLabel },
  blueskyDid: "did:plc:jttprfxjasemw7ebuk7g4pp4",
  domainVerifications: {
    google: "google-site-verification=0gyfRTApb84oQ70oMMZwW_NdQOU15S0fvTqQ8Xl0pOs",
    "google-recovery": "google-gws-recovery-domain-verification=78293144",
    tiktok: "tiktok-developers-site-verification=uaLiK7ir8LCIzfP1Q6gwHzDtMsCn2L8x",
  },
  googleDkim: {
    selector: "google",
    value:
      "v=DKIM1;k=rsa;p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA1Ji2B6Iy4zrXr+7FJpcCK1AqfberKrxwIBAUc+dPNFy6V1d7ofTlwgrjRcB1r143XpLSIo1xbaO4zEAp+nhH5oGEgUuv8d9oD33IB3JU3fV+gLYcCa3kPXjNUGz7cGUHre656oJAiM6HZ0tZXQCHcGJ5KZaeZ3/Nfc1pZ+QcXJNN9VDx9TwoJeP/ELiDDJOJFpEo2GupEO7ooJpE0xpDg/UFRqqSJvoor55Tcoc661FJByZx5epRVpVD/atSLpcSzowdpaaTVvhppoJ9BMYTas6s8mdIA67FSPe6mVQF/ZGuRU7PWh27B02VjePxwhcMl5GPFVeKtSAKT0vkYNO2pwIDAQAB",
  },
  broadcastMail: {
    subdomain: "updates",
    region: "eu-west-1",
    dmarc: "v=DMARC1; p=none;",
  },
  blogImageEdgeTtl: 86_400,
};

/**
 * What the Account stack reads as secrets: the owner's address, which the
 * owner's Access policy lets in, and the uptime server's addresses, kept
 * out of Git.
 */
export interface AccountSecrets {
  readonly ownerEmail: string;
  readonly uptimeIpv4: string;
  readonly uptimeIpv6: string | undefined;
}

const Ipv4Schema = Schema.String.check(Schema.makeFilter((address) => isIPv4(address)));
const Ipv6Schema = Schema.String.check(Schema.makeFilter((address) => isIPv6(address)));

/**
 * The secrets, from the stack's `secrets` providers: `.env` (Git-ignored)
 * or the process environment, which the password manager's command line
 * fills. `PEAL_UPTIME_IPV6` is optional: set it when the uptime server's
 * web server answers on it.
 */
export const readAccountSecrets = Effect.gen(function* () {
  const ownerEmail = yield* Config.NonEmptyString("PEAL_OWNER_EMAIL");
  const uptimeIpv4 = yield* Config.schema(Ipv4Schema, "PEAL_UPTIME_IPV4");
  const uptimeIpv6 = yield* Config.option(Config.schema(Ipv6Schema, "PEAL_UPTIME_IPV6"));

  return {
    ownerEmail,
    uptimeIpv4,
    uptimeIpv6: Option.getOrUndefined(uptimeIpv6),
  } satisfies AccountSecrets;
});
